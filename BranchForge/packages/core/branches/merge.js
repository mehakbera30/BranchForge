import { ORIGINAL, digest, invalidState, checkOriginal, mergeCommit, mergeAbort, requireNoMerge } from '../branches/mergeState.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HEAD_FILE, INDEX_FILE, OBJECT_TYPES, BranchForgeError } from '@branchforge/shared';
import { hasConflictMarkers, mergeTreesThreeWay } from '@branchforge/merge-engine';
import { createCommit } from '../commits/commit.js';
import { flattenTree } from '../commits/treeBuilder.js';
import { writeFileAtomic } from '../filesystem/atomic.js';
import {
  beginOperationJournal,
  completeOperationJournal,
  withRepoOperationLock
} from '../filesystem/journal.js';
import { scanWorkingTree } from '../filesystem/walker.js';
import { readIndex, writeIndex } from '../index/indexStore.js';
import {
  appendReflog,
  compareAndSwapLocalRef,
  readHead,
  resolveRevision,
  writeDetachedHead
} from '../refs/head.js';
import { openRepository } from '../repository/locator.js';
import { getRepositoryStatus } from '../repository/status.js';
import { findCommonAncestor } from './ancestors.js';
import { checkoutTarget } from './checkout.js';
import {
  detectMergeWorktreeCollisions,
  getPathKind,
  pruneEmptyParents
} from './pathSafety.js';

const MERGE_HEAD_FILE = 'MERGE_HEAD';
const MERGE_MSG_FILE = 'MERGE_MSG';
const MERGE_CONFLICTS_FILE = 'MERGE_CONFLICTS.json';

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function clearMergeState(forgeDir) {
  await fs.rm(path.join(forgeDir, ORIGINAL), { force: true });
  await fs.rm(path.join(forgeDir, MERGE_HEAD_FILE), { force: true });
  await fs.rm(path.join(forgeDir, MERGE_MSG_FILE), { force: true });
  await fs.rm(path.join(forgeDir, MERGE_CONFLICTS_FILE), { force: true });
}

function throwIfMergeCollisions(collisions) {
  if (collisions.length === 0) return;
  const preview = collisions
    .slice(0, 5)
    .map((c) => `  - ${c.path} (${c.reason})`)
    .join('\n');
  throw new BranchForgeError(
    `Merge aborted: local untracked files or path collisions would be overwritten:\n${preview}`,
    {
      code: 'DIRTY_WORKTREE',
      hint: 'Move, remove, or commit colliding untracked files/directories before merging.'
    }
  );
}

/**
 * Snapshot working-tree backups (`undoActions`) and apply deletes + writes atomically
 * with full rollback on error.
 */
async function applyMergeFilesystemChanges({
  repoRoot,
  forgeDir,
  objectStore,
  head,
  deletedPaths,
  entriesToApply,
  currentFiles,
  conflictMap = new Map(),
  journalName,
  afterWrite
}) {
  const indexPath = path.join(forgeDir, INDEX_FILE);
  const headPath = path.join(forgeDir, HEAD_FILE);
  const branchRefPath = head.symbolic && head.ref ? path.join(forgeDir, head.ref) : null;

  const originalIndexRaw = await fs.readFile(indexPath).catch((err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  const originalHeadRaw = await fs.readFile(headPath);
  const originalBranchRefRaw = branchRefPath
    ? await fs.readFile(branchRefPath).catch((err) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      })
    : null;

  const undoActions = [];
  let indexWritten = false;
  let metadataWritten = false;
  let journalId = null;

  const backupExistingFile = async (fullPath) => {
    const kind = await getPathKind(fullPath);
    if (kind === 'file') {
      const stat = await fs.stat(fullPath);
      const bytes = await fs.readFile(fullPath);
      undoActions.push({ type: 'restoreFile', fullPath, bytes, mode: stat.mode });
    }
  };

  try {
    journalId = await beginOperationJournal(
      forgeDir,
      journalName,
      head.symbolic && head.ref ? [head.ref] : []
    );

    // Step 1: Remove deleted paths (backing up prior contents for rollback)
    for (const delPath of deletedPaths) {
      const fullPath = path.join(repoRoot, delPath);
      const kind = await getPathKind(fullPath);
      if (kind === 'file') {
        await backupExistingFile(fullPath);
        await fs.rm(fullPath, { force: true });
        await pruneEmptyParents(repoRoot, delPath);
      }
    }

    // Step 2: Apply added/updated/merged entries cleanly
    const nextIndexEntries = [];
    for (const entry of entriesToApply) {
      const dest = path.join(repoRoot, entry.path);
      const conflict = conflictMap.get(entry.path);
      const existingCurrent = currentFiles.get(entry.path) || null;

      let bytesToWrite = null;
      if (conflict && conflict.mergedBuffer) {
        bytesToWrite = conflict.mergedBuffer;
      } else if (entry.contentBuffer) {
        bytesToWrite = entry.contentBuffer;
      } else if (
        existingCurrent &&
        existingCurrent.hash === entry.hash &&
        existingCurrent.mode === entry.mode &&
        (await getPathKind(dest)) === 'file'
      ) {
        bytesToWrite = null; // Identical committed state already on disk
      } else {
        bytesToWrite = await objectStore.readBlob(entry.hash);
      }

      if (bytesToWrite !== null) {
        const destKind = await getPathKind(dest);
        if (destKind === 'file') {
          await backupExistingFile(dest);
        } else {
          if (destKind === 'dir') {
            await fs.rm(dest, { recursive: true, force: true });
          }
          undoActions.push({ type: 'removeFile', fullPath: dest, relPath: entry.path });
        }

        await writeFileAtomic(dest, bytesToWrite);
        if (process.platform !== 'win32' && entry.mode === '100755') {
          await fs.chmod(dest, 0o755);
        }
      }

      const stat = await fs.stat(dest);
      nextIndexEntries.push({
        path: entry.path,
        mode: entry.mode,
        hash: entry.hash,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      });
    }

    await writeIndex(forgeDir, { version: 1, entries: nextIndexEntries });
    indexWritten = true;

    const closeJournal = async () => {
      if (journalId) {
        const currentId = journalId;
        journalId = null;
        await completeOperationJournal(forgeDir, currentId);
      }
    };

    metadataWritten = true;
    const result = await afterWrite({ undoActions, closeJournal });

    await closeJournal();
    return result;
  } catch (error) {
    for (let idx = undoActions.length - 1; idx >= 0; idx -= 1) {
      const action = undoActions[idx];
      try {
        if (action.type === 'restoreFile') {
          await writeFileAtomic(action.fullPath, action.bytes);
          if (process.platform !== 'win32' && action.mode !== undefined) {
            await fs.chmod(action.fullPath, action.mode & 0o777);
          }
        } else if (action.type === 'removeFile') {
          await fs.rm(action.fullPath, { force: true });
          await pruneEmptyParents(repoRoot, action.relPath);
        }
      } catch {
        // Best-effort rollback
      }
    }

    if (indexWritten) {
      try {
        if (originalIndexRaw !== null) {
          await writeFileAtomic(indexPath, originalIndexRaw);
        } else {
          await fs.rm(indexPath, { force: true });
        }
      } catch {
        // Best-effort rollback
      }
    }

    if (metadataWritten) {
      try {
        await writeFileAtomic(headPath, originalHeadRaw);
        if (branchRefPath && originalBranchRefRaw !== null) {
          await writeFileAtomic(branchRefPath, originalBranchRefRaw);
        }
        await clearMergeState(forgeDir);
      } catch {
        // Best-effort rollback
      }
    }

    if (journalId) {
      await completeOperationJournal(forgeDir, journalId).catch(() => {});
    }

    throw error;
  }
}

/**
 * Merge `targetRef` into the current HEAD/branch using fast-forward when possible
 * or three-way merging with conflict preservation otherwise.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} targetRef
 * @param {object} [options]
 * @param {boolean} [options.noFf=false]
 * @param {boolean} [options.allowUnrelated=false]
 * @param {string} [options.message]
 */
export async function mergeBranch(startDir = process.cwd(), targetRef, options = {}) {
  const { noFf = false, allowUnrelated = false, message } = options;
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, `merge:${targetRef}`, async () => {

  if (await fileExists(path.join(forgeDir, MERGE_HEAD_FILE))) {
    throw new BranchForgeError('A merge is already in progress.', {
      code: 'MERGE_IN_PROGRESS',
      hint: 'Resolve conflicts and run "forge merge --continue", or run "forge merge --abort".'
    });
  }

  await requireNoMerge(forgeDir);
  const status = await getRepositoryStatus(repoRoot);
  if (status.staged.length > 0 || status.unstaged.length > 0) {
    throw new BranchForgeError('Cannot merge with uncommitted staged or unstaged changes.', {
      code: 'DIRTY_WORKTREE',
      hint: 'Commit or restore your local changes before merging.'
    });
  }

  const head = await readHead(forgeDir);
  if (!head.hash) {
    throw new BranchForgeError('Cannot merge into an unborn HEAD with no commits.', {
      code: 'UNBORN_HEAD'
    });
  }

  const targetHash = await resolveRevision(forgeDir, objectStore, targetRef);
  if (!targetHash) {
    throw new BranchForgeError(`Revision "${targetRef}" does not resolve to a commit.`, {
      code: 'REVISION_NOT_FOUND'
    });
  }

  if (head.hash === targetHash) {
    return {
      repoRoot,
      status: 'up-to-date',
      hash: head.hash,
      shortHash: head.hash.slice(0, 7)
    };
  }

  const mergeBase = await findCommonAncestor(objectStore, head.hash, targetHash);

  if (mergeBase === targetHash) {
    return {
      repoRoot,
      status: 'up-to-date',
      hash: head.hash,
      shortHash: head.hash.slice(0, 7)
    };
  }

  if (!mergeBase && !allowUnrelated) {
    throw new BranchForgeError(
      `Refusing to merge unrelated histories ("${head.branch || head.hash.slice(0, 7)}" and "${targetRef}").`,
      {
        code: 'UNRELATED_HISTORIES',
        hint: 'Pass --allow-unrelated if combining independent commit roots is intentional.'
      }
    );
  }

  // Fast-forward merge
  if (mergeBase === head.hash && !noFf) {
    const targetCommit = await objectStore.readCommit(targetHash);
    const targetFiles = await flattenTree(objectStore, targetCommit.tree);
    const headCommit = await objectStore.readCommit(head.hash);
    const headFiles = await flattenTree(objectStore, headCommit.tree);

    const plannedDeleteSet = new Set();
    for (const oldPath of headFiles.keys()) {
      if (!targetFiles.has(oldPath)) {
        plannedDeleteSet.add(oldPath);
      }
    }

    const { files: workingFiles } = await scanWorkingTree(repoRoot);
    const workingSet = new Set(workingFiles.map((f) => f.path));

    const collisions = await detectMergeWorktreeCollisions({
      repoRoot,
      currentFiles: headFiles,
      plannedEntries: targetFiles.values(),
      plannedDeleteSet,
      workingSet
    });
    throwIfMergeCollisions(collisions);

    // Pre-verify all required target blobs exist before touching working tree or index
    for (const entry of targetFiles.values()) {
      if (!(await objectStore.exists(entry.hash))) {
        throw new BranchForgeError(`Object not found: ${entry.hash}`, {
          code: 'OBJECT_NOT_FOUND',
          hint: 'Run "forge verify" to inspect repository integrity.'
        });
      }
    }

    return applyMergeFilesystemChanges({
      repoRoot,
      forgeDir,
      objectStore,
      head,
      deletedPaths: plannedDeleteSet,
      entriesToApply: targetFiles.values(),
      currentFiles: headFiles,
      journalName: `merge:ff:${targetRef}`,
      afterWrite: async () => {
        if (head.symbolic && head.ref) {
          const cas = await compareAndSwapLocalRef(forgeDir, head.ref, head.hash, targetHash);
          if (!cas.ok) {
            throw new BranchForgeError(`Branch "${head.branch}" moved concurrently during merge.`, {
              code: 'CONCURRENT_REF_UPDATE'
            });
          }
          await appendReflog(forgeDir, head.ref, {
            oldHash: head.hash,
            newHash: targetHash,
            author: 'BranchForge Merge',
            timestamp: new Date().toISOString(),
            action: `merge ${targetRef}: Fast-forward`
          });
        } else {
          await writeDetachedHead(forgeDir, targetHash);
        }

        await appendReflog(forgeDir, 'HEAD', {
          oldHash: head.hash,
          newHash: targetHash,
          author: 'BranchForge Merge',
          timestamp: new Date().toISOString(),
          action: `merge ${targetRef}: Fast-forward`
        });

        return {
          repoRoot,
          status: 'fast-forward',
          branch: head.branch,
          previousHash: head.hash,
          hash: targetHash,
          shortHash: targetHash.slice(0, 7)
        };
      }
    });
  }

  // Three-way merge
  const headCommit = await objectStore.readCommit(head.hash);
  const targetCommit = await objectStore.readCommit(targetHash);
  const baseFiles = mergeBase
    ? await flattenTree(objectStore, (await objectStore.readCommit(mergeBase)).tree)
    : new Map();
  const currentFiles = await flattenTree(objectStore, headCommit.tree);
  const incomingFiles = await flattenTree(objectStore, targetCommit.tree);

  const currentLabel = head.branch || head.hash.slice(0, 7);
  const mergeResult = await mergeTreesThreeWay(objectStore, baseFiles, currentFiles, incomingFiles, {
    currentLabel,
    incomingLabel: targetRef
  });

  const plannedDeleteSet = new Set(mergeResult.deletedPaths);
  const { files: workingFiles } = await scanWorkingTree(repoRoot);
  const workingSet = new Set(workingFiles.map((f) => f.path));

  const collisions = await detectMergeWorktreeCollisions({
    repoRoot,
    currentFiles,
    plannedEntries: mergeResult.entries,
    plannedDeleteSet,
    workingSet
  });
  throwIfMergeCollisions(collisions);

  const conflictMap = new Map(mergeResult.conflicts.map((c) => [c.path, c]));

  // Pre-verify all required blobs exist before mutating working tree
  for (const entry of mergeResult.entries) {
    const conflict = conflictMap.get(entry.path);
    if (conflict?.mergedBuffer || entry.contentBuffer) continue;
    if (!(await objectStore.exists(entry.hash))) {
      throw new BranchForgeError(`Object not found: ${entry.hash}`, {
        code: 'OBJECT_NOT_FOUND',
        hint: 'Run "forge verify" to inspect repository integrity.'
      });
    }
  }

  const defaultMessage = `Merge ${targetRef} into ${currentLabel}`;
  const commitMessage = message || defaultMessage;

  return applyMergeFilesystemChanges({
    repoRoot,
    forgeDir,
    objectStore,
    head,
    deletedPaths: mergeResult.deletedPaths,
    entriesToApply: mergeResult.entries,
    currentFiles,
    conflictMap,
    journalName: `merge:3way:${targetRef}`,
    afterWrite: async ({ closeJournal }) => {
      if (mergeResult.clean) {
        await closeJournal();
        const commitRes = await createCommit(repoRoot, {
          message: commitMessage,
          extraParents: [targetHash],
          allowEmpty: true
        });

        return {
          repoRoot,
          status: 'merged',
          branch: head.branch,
          mergeBase,
          hash: commitRes.hash,
          shortHash: commitRes.shortHash,
          parents: commitRes.parents
        };
      }

      // Preserve conflict metadata so user can resolve and run `forge merge --continue` or `--abort`
      await writeFileAtomic(path.join(forgeDir, MERGE_HEAD_FILE), `${targetHash}\n`);
      await writeFileAtomic(path.join(forgeDir, MERGE_MSG_FILE), `${commitMessage}\n`);
      const serializableConflicts = mergeResult.conflicts.map((c) => ({
        path: c.path,
        type: c.type,
        message: c.message,
        regions: c.textConflicts?.length || 1
      }));
      await writeFileAtomic(path.join(forgeDir, ORIGINAL), JSON.stringify({
        hash: head.hash, branch: head.branch ?? null, target: targetHash,
        digest: digest(JSON.stringify(serializableConflicts))
      }));
      await writeFileAtomic(
        path.join(forgeDir, MERGE_CONFLICTS_FILE),
        `${JSON.stringify(serializableConflicts, null, 2)}\n`
      );

      return {
        repoRoot,
        status: 'conflict',
        mergeBase,
        mergeHead: targetHash,
        conflicts: serializableConflicts
      };
    }
  });
  });
}

/**
 * Abort an in-progress conflicted merge and restore HEAD cleanly.
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function abortMerge(startDir = process.cwd()) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, 'merge:abort', async () => {
    if (!(await fileExists(path.join(forgeDir, MERGE_HEAD_FILE)))) {
      throw new BranchForgeError('There is no merge in progress to abort.', {
        code: 'NO_MERGE_IN_PROGRESS'
      });
    }

    const head = await readHead(forgeDir);
    const target = (await fs.readFile(path.join(forgeDir, MERGE_HEAD_FILE), 'utf8')).trim();
    await checkOriginal(forgeDir, head, target);
    await checkoutTarget(repoRoot, head.branch || head.hash, { force: true, [mergeAbort]: true });
    await clearMergeState(forgeDir);

    return {
      repoRoot,
      aborted: true,
      restoredTo: head.branch || head.hash.slice(0, 7)
    };
  });
}

/**
 * Complete an in-progress merge after all conflicts have been resolved and staged.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {object} [options]
 * @param {string} [options.message]
 */
export async function continueMerge(startDir = process.cwd(), { message } = {}) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, 'merge:continue', async () => {
  const mergeHeadPath = path.join(forgeDir, MERGE_HEAD_FILE);

  if (!(await fileExists(mergeHeadPath))) {
    throw new BranchForgeError('There is no merge in progress to continue.', {
      code: 'NO_MERGE_IN_PROGRESS'
    });
  }

  const mergeHeadHash = (await fs.readFile(mergeHeadPath, 'utf8')).trim();
  let defaultMsg = `Merge ${mergeHeadHash.slice(0, 7)}`;
  try {
    defaultMsg = (await fs.readFile(path.join(forgeDir, MERGE_MSG_FILE), 'utf8')).trim() || defaultMsg;
  } catch {
    // Use fallback message
  }

  const original = await checkOriginal(forgeDir, await readHead(forgeDir), mergeHeadHash);
  let conflicts;
  try {
    conflicts = JSON.parse(await fs.readFile(path.join(forgeDir, MERGE_CONFLICTS_FILE), 'utf8'));
  } catch {
    throw invalidState();
  }
  if (!Array.isArray(conflicts) || !conflicts.length ||
      digest(JSON.stringify(conflicts)) !== original.digest) {
    throw invalidState();
  }

  const index = await readIndex(forgeDir);
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));

  for (const conflict of conflicts) {
    const filePath = conflict.path;
    const fullPath = path.join(repoRoot, filePath);
    const indexed = indexMap.get(filePath);

    let diskBytes = null;
    try {
      diskBytes = await fs.readFile(fullPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    if (diskBytes !== null) {
      const text = diskBytes.toString('utf8');
      if (hasConflictMarkers(text)) {
        throw new BranchForgeError(
          `Unresolved conflict markers remain in "${filePath}".`,
          {
            code: 'UNRESOLVED_CONFLICTS',
            hint: 'Edit the file to remove <<<<<<< / ======= / >>>>>>> markers, then run "forge add <file>".'
          }
        );
      }

      const workHash = objectStore.hashObject(OBJECT_TYPES.BLOB, diskBytes);
      if (!indexed || indexed.hash !== workHash) {
        throw new BranchForgeError(
          `Resolved conflict in "${filePath}" is not staged yet.`,
          {
            code: 'UNSTAGED_CONFLICT_RESOLUTION',
            hint: `Run "forge add ${filePath}" before running "forge merge --continue".`
          }
        );
      }
    } else if (indexed) {
      throw new BranchForgeError(
        `Deleted conflicted file "${filePath}" has not been staged yet.`,
        {
          code: 'UNSTAGED_CONFLICT_RESOLUTION',
          hint: `Run "forge add ${filePath}" to stage the deletion before "forge merge --continue".`
        }
      );
    }
  }

  const commitRes = await createCommit(repoRoot, {
    message: message || defaultMsg,
    [mergeCommit]: true,
    extraParents: [mergeHeadHash],
    allowEmpty: true
  });

  await clearMergeState(forgeDir);

  return {
    repoRoot,
    status: 'merged',
    hash: commitRes.hash,
    shortHash: commitRes.shortHash,
    parents: commitRes.parents
  };
  });
}
