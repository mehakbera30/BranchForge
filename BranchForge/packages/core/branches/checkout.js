import { requireNoMerge, mergeAbort } from '../branches/mergeState.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  HEAD_FILE,
  HEADS_DIR,
  INDEX_FILE,
  OBJECT_TYPES,
  REFS_DIR,
  BranchForgeError
} from '@branchforge/shared';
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
  readHead,
  readRef,
  resolveRevision,
  writeDetachedHead,
  writeRef,
  writeSymbolicHead
} from '../refs/head.js';
import { openRepository } from '../repository/locator.js';
import { validateBranchName } from './branch.js';
import {
  collectFilesUnderDir,
  getAncestorPrefixes,
  getPathKind,
  pruneEmptyParents
} from './pathSafety.js';

function entriesEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.hash === b.hash && a.mode === b.mode;
}

async function resolveCommitTarget(forgeDir, objectStore, target) {
  const branchRef = `${REFS_DIR}/${HEADS_DIR}/${target}`;
  const branchHash = await readRef(forgeDir, branchRef);
  if (branchHash) {
    return { mode: 'branch', branch: target, ref: branchRef, hash: branchHash };
  }

  let hash = await resolveRevision(forgeDir, objectStore, target);
  if (!hash) {
    throw new BranchForgeError(`Revision "${target}" does not point to any commit.`, {
      code: 'REVISION_NOT_FOUND'
    });
  }

  let obj = await objectStore.readObject(hash);
  if (obj.type === OBJECT_TYPES.TAG) {
    const tag = await objectStore.readTag(hash);
    hash = tag.object;
    obj = await objectStore.readObject(hash);
  }

  if (obj.type !== OBJECT_TYPES.COMMIT) {
    throw new BranchForgeError(`Target "${target}" resolves to a ${obj.type}, not a commit.`, {
      code: 'TYPE_MISMATCH'
    });
  }

  return { mode: 'detached', branch: null, ref: null, hash };
}

/**
 * Switch branches or checkout a specific commit (detached HEAD), protecting
 * uncommitted staged, unstaged, and untracked changes unless `{ force: true }`.
 *
 * When switching between branches whose committed state for a path is identical
 * (`HEAD[path] === target[path]`), local staged and unstaged changes (including
 * unstaged deletions, modifications, staged modifications, staged deletions, and
 * unrelated staged additions) are preserved untouched.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} target Branch name, tag name, or commit hash/prefix
 * @param {object} [options]
 * @param {boolean} [options.create=false] Create branch `target` before switching (`-b`)
 * @param {string} [options.startPoint='HEAD'] Base revision when `create` is true
 * @param {boolean} [options.force=false] Discard local conflicts during checkout
 */
export async function checkoutTarget(startDir = process.cwd(), target, options = {}) {
  function refuseAbort(file) {
    throw new BranchForgeError(`Move the obstructing path "${file}" before aborting the merge.`, {
      code: 'DIRTY_WORKTREE'
    });
  }
  const { create = false, startPoint = 'HEAD', force = false } = options;
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, `checkout:${target}`, async () => {
  if (!options[mergeAbort]) await requireNoMerge(forgeDir);
  const head = await readHead(forgeDir);

  let resolved;
  if (create) {
    validateBranchName(target);
    const branchRef = `${REFS_DIR}/${HEADS_DIR}/${target}`;
    if (await readRef(forgeDir, branchRef)) {
      throw new BranchForgeError(`Branch "${target}" already exists.`, {
        code: 'BRANCH_EXISTS',
        hint: `Run "forge checkout ${target}" without -b to switch to it.`
      });
    }
    const baseHash = await resolveRevision(forgeDir, objectStore, startPoint);
    if (!baseHash) {
      throw new BranchForgeError(`Cannot create branch "${target}": "${startPoint}" has no commits yet.`, {
        code: 'UNBORN_HEAD'
      });
    }
    await objectStore.readCommit(baseHash);
    resolved = { mode: 'branch', branch: target, ref: branchRef, hash: baseHash };
  } else {
    resolved = await resolveCommitTarget(forgeDir, objectStore, target);
  }

  const targetCommit = await objectStore.readCommit(resolved.hash);
  const targetFiles = await flattenTree(objectStore, targetCommit.tree);

  let headFiles = new Map();
  if (head.hash) {
    const headCommit = await objectStore.readCommit(head.hash);
    headFiles = await flattenTree(objectStore, headCommit.tree);
  }

  const index = await readIndex(forgeDir);
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));
  // Abort may discard tracked resolutions, but never recursively remove local data.
  if (options[mergeAbort]) {
    for (const file of new Set([...targetFiles.keys(), ...indexMap.keys()])) {
      for (const prefix of getAncestorPrefixes(file)) {
        const kind = await getPathKind(path.join(repoRoot, prefix));
        if (kind && kind !== 'dir') refuseAbort(prefix);
      }
      const kind = await getPathKind(path.join(repoRoot, file));
      if (kind && (kind !== 'file' || !indexMap.has(file))) refuseAbort(file);
    }
  }
  const { files: workingFiles } = await scanWorkingTree(repoRoot);
  const workingSet = new Set(workingFiles.map((f) => f.path));

  // Determine which HEAD-tracked paths will be removed because target does not have them
  const pathsToRemoveFromHead = new Set();
  for (const oldPath of headFiles.keys()) {
    if (!targetFiles.has(oldPath)) {
      pathsToRemoveFromHead.add(oldPath);
    }
  }

  // Dirty-worktree and path-transition collision checks BEFORE touching any file
  if (!force) {
    const conflicts = [];
    const seenConflicts = new Set();
    const pushConflict = (filePath, reason) => {
      const key = `${filePath}:${reason}`;
      if (seenConflicts.has(key)) return;
      seenConflicts.add(key);
      conflicts.push({ path: filePath, reason });
    };

    const candidatePaths = new Set([
      ...headFiles.keys(),
      ...targetFiles.keys(),
      ...indexMap.keys()
    ]);

    for (const filePath of candidatePaths) {
      const h = headFiles.get(filePath) || null;
      const i = indexMap.get(filePath) || null;
      const t = targetFiles.get(filePath) || null;

      // Identical committed state in HEAD and target: preserve local index & working tree
      if (entriesEqual(h, t)) {
        continue;
      }

      // Staged deletion that matches target deletion when disk file is already gone
      if (h !== null && t === null && i === null) {
        const diskKind = await getPathKind(path.join(repoRoot, filePath));
        if (diskKind !== null) {
          pushConflict(filePath, 'staged local changes');
        }
        continue;
      }

      // 1. Staged change on a path whose committed state differs between HEAD and target
      if (!entriesEqual(h, i)) {
        pushConflict(filePath, 'staged local changes');
        continue;
      }

      // 2. Unstaged modification, deletion, or type change on a tracked path
      if (h !== null) {
        if (!workingSet.has(filePath)) {
          pushConflict(filePath, 'unstaged file deletion');
        } else {
          const bytes = await fs.readFile(path.join(repoRoot, filePath));
          const workHash = objectStore.hashObject(OBJECT_TYPES.BLOB, bytes);
          if (workHash !== i.hash) {
            pushConflict(filePath, 'unstaged local modifications');
          }
        }
        continue;
      }

      // 3. Path is newly added by target (`h === null && i === null && t !== null`)
      const destPath = path.join(repoRoot, filePath);
      const diskKind = await getPathKind(destPath);
      if (workingSet.has(filePath) || diskKind === 'file') {
        pushConflict(filePath, 'untracked working file would be overwritten');
      } else if (diskKind === 'dir') {
        // Directory exists at `filePath`: safe ONLY if every file inside it is being removed by checkout
        const children = await collectFilesUnderDir(destPath, filePath);
        const hasBlockingChild = children.some((childPath) => !pathsToRemoveFromHead.has(childPath));
        if (hasBlockingChild) {
          pushConflict(filePath, 'untracked directory would be overwritten');
        }
      }
    }

    // 4. Ancestor file-to-directory prefix collisions (e.g. target wants `a/b.txt`, disk/index has file `a`)
    for (const filePath of targetFiles.keys()) {
      for (const prefix of getAncestorPrefixes(filePath)) {
        if (pathsToRemoveFromHead.has(prefix)) continue;
        const prefixKind = await getPathKind(path.join(repoRoot, prefix));
        if (workingSet.has(prefix) || prefixKind === 'file') {
          pushConflict(prefix, 'untracked working file would be overwritten');
        } else if (indexMap.has(prefix) && !headFiles.has(prefix)) {
          pushConflict(prefix, 'staged local changes');
        }
      }
    }

    if (conflicts.length > 0) {
      const preview = conflicts
        .slice(0, 5)
        .map((c) => `  - ${c.path} (${c.reason})`)
        .join('\n');
      throw new BranchForgeError(
        `Checkout aborted: local changes would be overwritten:\n${preview}`,
        {
          code: 'DIRTY_WORKTREE',
          hint: 'Commit your changes, restore them with "forge restore", or pass --force.'
        }
      );
    }
  }

  // Verify all target blobs that may be written exist before mutating the working tree
  for (const [filePath, targetEntry] of targetFiles.entries()) {
    const existingHead = headFiles.get(filePath) || null;
    if (!force && entriesEqual(existingHead, targetEntry)) {
      continue;
    }
    if (!(await objectStore.exists(targetEntry.hash))) {
      throw new BranchForgeError(`Object not found: ${targetEntry.hash}`, {
        code: 'OBJECT_NOT_FOUND',
        hint: 'Run "forge verify" to inspect repository integrity.'
      });
    }
  }

  // Snapshot index & HEAD for atomic rollback if an unexpected I/O or corrupt-object error occurs
  const indexPath = path.join(forgeDir, INDEX_FILE);
  const headPath = path.join(forgeDir, HEAD_FILE);
  let originalIndexRaw = null;
  try {
    originalIndexRaw = await fs.readFile(indexPath);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const originalHeadRaw = await fs.readFile(headPath);

  const undoActions = [];
  let indexWritten = false;
  let headWritten = false;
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
    // Step 1: Remove files present in old HEAD (or old index if forced) that are absent in target
    const pathsToConsiderRemoving = new Set([...pathsToRemoveFromHead]);
    if (force) {
      for (const k of indexMap.keys()) {
        if (!targetFiles.has(k)) pathsToConsiderRemoving.add(k);
      }
    }

    let filesRemoved = 0;
    for (const oldPath of pathsToConsiderRemoving) {
      const fullPath = path.join(repoRoot, oldPath);
      const kind = await getPathKind(fullPath);
      if (kind === 'file') {
        await backupExistingFile(fullPath);
        await fs.rm(fullPath, { force: true });
        await pruneEmptyParents(repoRoot, oldPath);
        filesRemoved += 1;
      } else if (kind === 'dir' && force) {
        if (options[mergeAbort]) refuseAbort(oldPath);
        await fs.rm(fullPath, { recursive: true, force: true });
        await pruneEmptyParents(repoRoot, oldPath);
        filesRemoved += 1;
      }
    }

    // Step 2: Write or update target tree files and construct the next index
    let filesUpdated = 0;
    const nextIndexEntries = [];

    for (const [filePath, targetEntry] of targetFiles.entries()) {
      const existingHead = headFiles.get(filePath) || null;
      const existingIndex = indexMap.get(filePath) || null;

      // When !force and HEAD[path] === target[path], preserve local disk & index state verbatim
      if (!force && entriesEqual(existingHead, targetEntry)) {
        if (existingIndex) {
          nextIndexEntries.push(existingIndex);
        }
        continue;
      }

      const destPath = path.join(repoRoot, filePath);

      // Clear any obstructing ancestor files when forcing file-to-directory transitions
      if (force) {
        for (const prefix of getAncestorPrefixes(filePath)) {
          const prefixPath = path.join(repoRoot, prefix);
          if ((await getPathKind(prefixPath)) === 'file') {
            if (options[mergeAbort]) refuseAbort(prefix);
            await backupExistingFile(prefixPath);
            await fs.rm(prefixPath, { force: true });
          }
        }
      }

      const destKind = await getPathKind(destPath);
      let needsWrite = true;

      if (destKind === 'file') {
        const diskBytes = await fs.readFile(destPath);
        if (objectStore.hashObject(OBJECT_TYPES.BLOB, diskBytes) === targetEntry.hash) {
          needsWrite = false;
        }
      } else if (destKind === 'dir') {
        // Empty dir (from pruned tracked files) or forced directory-to-file replacement
        if (options[mergeAbort]) refuseAbort(filePath);
        await fs.rm(destPath, { recursive: true, force: true });
      }

      if (needsWrite) {
        const blobBytes = await objectStore.readBlob(targetEntry.hash);
        if (destKind === 'file') {
          await backupExistingFile(destPath);
        } else {
          undoActions.push({ type: 'removeFile', fullPath: destPath, relPath: filePath });
        }
        await writeFileAtomic(destPath, blobBytes);
        if (process.platform !== 'win32' && targetEntry.mode === '100755') {
          await fs.chmod(destPath, 0o755);
        }
        filesUpdated += 1;
      }

      const stat = await fs.stat(destPath);
      nextIndexEntries.push({
        path: filePath,
        mode: targetEntry.mode,
        hash: targetEntry.hash,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      });
    }

    // Preserve unrelated staged additions when !force and absent from both HEAD and target
    if (!force) {
      for (const [idxPath, idxEntry] of indexMap.entries()) {
        if (!headFiles.has(idxPath) && !targetFiles.has(idxPath)) {
          nextIndexEntries.push(idxEntry);
        }
      }
    }

    journalId = await beginOperationJournal(
      forgeDir,
      `checkout:${target}`,
      create && resolved.ref ? [resolved.ref] : []
    );

    await writeIndex(forgeDir, { version: index.version, entries: nextIndexEntries });
    indexWritten = true;

    if (create) {
      await writeRef(forgeDir, resolved.ref, resolved.hash);
    }

    if (resolved.mode === 'branch') {
      await writeSymbolicHead(forgeDir, resolved.ref);
    } else {
      await writeDetachedHead(forgeDir, resolved.hash);
    }
    headWritten = true;

    await appendReflog(forgeDir, 'HEAD', {
      oldHash: head.hash,
      newHash: resolved.hash,
      author: 'BranchForge Checkout',
      timestamp: new Date().toISOString(),
      action: `checkout: moving from ${head.branch || head.hash?.slice(0, 7) || 'unborn'} to ${target}`
    });

    await completeOperationJournal(forgeDir, journalId);

    return {
      repoRoot,
      mode: resolved.mode,
      branch: resolved.branch,
      hash: resolved.hash,
      shortHash: resolved.hash.slice(0, 7),
      created: Boolean(create),
      filesUpdated,
      filesRemoved
    };
  } catch (error) {
    // Rollback working tree and repository metadata in reverse order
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

    if (headWritten) {
      try {
        await writeFileAtomic(headPath, originalHeadRaw);
      } catch {
        // Best-effort rollback
      }
    }

    if (journalId) {
      await completeOperationJournal(forgeDir, journalId).catch(() => {});
    }

    throw error;
  }
  });
}
