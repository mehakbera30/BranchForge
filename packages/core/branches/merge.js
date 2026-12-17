import fs from 'node:fs/promises';
import path from 'node:path';
import { OBJECT_TYPES, BranchForgeError } from '@branchforge/shared';
import { hasConflictMarkers, mergeTreesThreeWay } from '@branchforge/merge-engine';
import { createCommit } from '../commits/commit.js';
import { flattenTree } from '../commits/treeBuilder.js';
import { writeFileAtomic } from '../filesystem/atomic.js';
import { readIndex, writeIndex } from '../index/indexStore.js';
import { appendReflog, readHead, resolveRevision, writeDetachedHead, writeRef } from '../refs/head.js';
import { openRepository } from '../repository/locator.js';
import { getRepositoryStatus } from '../repository/status.js';
import { findCommonAncestor } from './ancestors.js';
import { checkoutTarget } from './checkout.js';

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
  await fs.rm(path.join(forgeDir, MERGE_HEAD_FILE), { force: true });
  await fs.rm(path.join(forgeDir, MERGE_MSG_FILE), { force: true });
  await fs.rm(path.join(forgeDir, MERGE_CONFLICTS_FILE), { force: true });
}

async function pruneEmptyParents(repoRoot, filePath) {
  let dir = path.dirname(path.join(repoRoot, filePath));
  while (dir !== repoRoot && dir.startsWith(repoRoot)) {
    try {
      const entries = await fs.readdir(dir);
      if (entries.length > 0) break;
      await fs.rmdir(dir);
      dir = path.dirname(dir);
    } catch {
      break;
    }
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

  if (await fileExists(path.join(forgeDir, MERGE_HEAD_FILE))) {
    throw new BranchForgeError('A merge is already in progress.', {
      code: 'MERGE_IN_PROGRESS',
      hint: 'Resolve conflicts and run "forge merge --continue", or run "forge merge --abort".'
    });
  }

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

    for (const oldPath of headFiles.keys()) {
      if (!targetFiles.has(oldPath)) {
        await fs.rm(path.join(repoRoot, oldPath), { force: true });
        await pruneEmptyParents(repoRoot, oldPath);
      }
    }

    const nextIndexEntries = [];
    for (const [filePath, entry] of targetFiles.entries()) {
      const dest = path.join(repoRoot, filePath);
      const bytes = await objectStore.readBlob(entry.hash);
      await writeFileAtomic(dest, bytes);
      if (process.platform !== 'win32' && entry.mode === '100755') {
        await fs.chmod(dest, 0o755);
      }
      const stat = await fs.stat(dest);
      nextIndexEntries.push({
        path: filePath,
        mode: entry.mode,
        hash: entry.hash,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      });
    }

    await writeIndex(forgeDir, { version: 1, entries: nextIndexEntries });

    if (head.symbolic && head.ref) {
      await writeRef(forgeDir, head.ref, targetHash);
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

  // Apply deleted paths and merged/conflicted files to working directory
  for (const delPath of mergeResult.deletedPaths) {
    await fs.rm(path.join(repoRoot, delPath), { force: true });
    await pruneEmptyParents(repoRoot, delPath);
  }

  const conflictMap = new Map(mergeResult.conflicts.map((c) => [c.path, c]));
  const nextIndexEntries = [];

  for (const entry of mergeResult.entries) {
    const dest = path.join(repoRoot, entry.path);
    const conflict = conflictMap.get(entry.path);

    let bytesToWrite;
    if (conflict && conflict.mergedBuffer) {
      bytesToWrite = conflict.mergedBuffer;
    } else if (entry.contentBuffer) {
      bytesToWrite = entry.contentBuffer;
    } else {
      bytesToWrite = await objectStore.readBlob(entry.hash);
    }

    await writeFileAtomic(dest, bytesToWrite);
    if (process.platform !== 'win32' && entry.mode === '100755') {
      await fs.chmod(dest, 0o755);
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

  const defaultMessage = `Merge ${targetRef} into ${currentLabel}`;
  const commitMessage = message || defaultMessage;

  if (mergeResult.clean) {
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

/**
 * Abort an in-progress conflicted merge and restore HEAD cleanly.
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function abortMerge(startDir = process.cwd()) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  if (!(await fileExists(path.join(forgeDir, MERGE_HEAD_FILE)))) {
    throw new BranchForgeError('There is no merge in progress to abort.', {
      code: 'NO_MERGE_IN_PROGRESS'
    });
  }

  const head = await readHead(forgeDir);
  await checkoutTarget(repoRoot, head.branch || head.hash, { force: true });
  await clearMergeState(forgeDir);

  return {
    repoRoot,
    aborted: true,
    restoredTo: head.branch || head.hash.slice(0, 7)
  };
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

  let conflicts = [];
  try {
    conflicts = JSON.parse(await fs.readFile(path.join(forgeDir, MERGE_CONFLICTS_FILE), 'utf8'));
  } catch {
    conflicts = [];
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
}
