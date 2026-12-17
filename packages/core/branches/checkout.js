import fs from 'node:fs/promises';
import path from 'node:path';
import {
  HEADS_DIR,
  OBJECT_TYPES,
  REFS_DIR,
  BranchForgeError
} from '@branchforge/shared';
import { flattenTree } from '../commits/treeBuilder.js';
import { writeFileAtomic } from '../filesystem/atomic.js';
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
 * @param {string} [startDir=process.cwd()]
 * @param {string} target Branch name, tag name, or commit hash/prefix
 * @param {object} [options]
 * @param {boolean} [options.create=false] Create branch `target` before switching (`-b`)
 * @param {string} [options.startPoint='HEAD'] Base revision when `create` is true
 * @param {boolean} [options.force=false] Discard local conflicts during checkout
 */
export async function checkoutTarget(startDir = process.cwd(), target, options = {}) {
  const { create = false, startPoint = 'HEAD', force = false } = options;
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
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
  const { files: workingFiles } = await scanWorkingTree(repoRoot);
  const workingSet = new Set(workingFiles.map((f) => f.path));

  // Dirty-worktree protection check BEFORE touching any file
  if (!force) {
    const conflicts = [];
    const candidatePaths = new Set([
      ...headFiles.keys(),
      ...targetFiles.keys(),
      ...indexMap.keys()
    ]);

    for (const filePath of candidatePaths) {
      const h = headFiles.get(filePath) || null;
      const i = indexMap.get(filePath) || null;
      const t = targetFiles.get(filePath) || null;

      const headDiffersFromTarget = (h?.hash ?? null) !== (t?.hash ?? null) || (h?.mode ?? null) !== (t?.mode ?? null);
      const indexDiffersFromTarget = (i?.hash ?? null) !== (t?.hash ?? null) || (i?.mode ?? null) !== (t?.mode ?? null);

      if (!headDiffersFromTarget && !indexDiffersFromTarget) {
        continue;
      }

      // 1. Staged change on a path affected by checkout
      if ((h?.hash ?? null) !== (i?.hash ?? null)) {
        conflicts.push({ path: filePath, reason: 'staged local changes' });
        continue;
      }

      // 2. Unstaged modification or untracked collision on disk
      if (workingSet.has(filePath)) {
        const bytes = await fs.readFile(path.join(repoRoot, filePath));
        const workHash = objectStore.hashObject(OBJECT_TYPES.BLOB, bytes);

        if (!i && t) {
          conflicts.push({ path: filePath, reason: 'untracked working file would be overwritten' });
        } else if (i && workHash !== i.hash) {
          conflicts.push({ path: filePath, reason: 'unstaged local modifications' });
        }
      } else if (i && headDiffersFromTarget) {
        conflicts.push({ path: filePath, reason: 'unstaged file deletion' });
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

  // Delete files present in old HEAD (or old index if forced) that are absent in target
  const pathsToConsiderRemoving = new Set([...headFiles.keys()]);
  if (force) {
    for (const k of indexMap.keys()) pathsToConsiderRemoving.add(k);
  }

  let filesRemoved = 0;
  for (const oldPath of pathsToConsiderRemoving) {
    if (!targetFiles.has(oldPath)) {
      const fullPath = path.join(repoRoot, oldPath);
      await fs.rm(fullPath, { force: true });
      await pruneEmptyParents(repoRoot, oldPath);
      filesRemoved += 1;
    }
  }

  // Write or update target tree files atomically
  let filesUpdated = 0;
  const nextIndexEntries = [];

  for (const [filePath, targetEntry] of targetFiles.entries()) {
    const existingIndex = indexMap.get(filePath);
    const existingHead = headFiles.get(filePath);

    // If not forced and HEAD[path] === target[path], preserve local clean/unstaged untouched state
    const untouchedAcrossSwitch =
      !force &&
      existingHead &&
      existingHead.hash === targetEntry.hash &&
      existingHead.mode === targetEntry.mode &&
      existingIndex &&
      existingIndex.hash === existingHead.hash;

    const destPath = path.join(repoRoot, filePath);
    let needsWrite = true;

    if (untouchedAcrossSwitch && workingSet.has(filePath)) {
      needsWrite = false;
    } else if (workingSet.has(filePath)) {
      const diskBytes = await fs.readFile(destPath);
      if (objectStore.hashObject(OBJECT_TYPES.BLOB, diskBytes) === targetEntry.hash) {
        needsWrite = false;
      }
    }

    if (needsWrite) {
      const blobBytes = await objectStore.readBlob(targetEntry.hash);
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

  // Preserve unrelated staged additions if !force and they are absent from both HEAD and target
  if (!force) {
    for (const [idxPath, idxEntry] of indexMap.entries()) {
      if (!headFiles.has(idxPath) && !targetFiles.has(idxPath)) {
        nextIndexEntries.push(idxEntry);
      }
    }
  }

  await writeIndex(forgeDir, { version: index.version, entries: nextIndexEntries });

  if (create) {
    await writeRef(forgeDir, resolved.ref, resolved.hash);
  }

  if (resolved.mode === 'branch') {
    await writeSymbolicHead(forgeDir, resolved.ref);
  } else {
    await writeDetachedHead(forgeDir, resolved.hash);
  }

  await appendReflog(forgeDir, 'HEAD', {
    oldHash: head.hash,
    newHash: resolved.hash,
    author: 'BranchForge Checkout',
    timestamp: new Date().toISOString(),
    action: `checkout: moving from ${head.branch || head.hash?.slice(0, 7) || 'unborn'} to ${target}`
  });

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
}
