import { requireNoMerge } from '../branches/mergeState.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HEADS_DIR, REFS_DIR, BranchForgeError } from '@branchforge/shared';
import { flattenTree } from '../commits/treeBuilder.js';
import { withLock } from '../filesystem/atomic.js';
import { withRepoOperationLock } from '../filesystem/journal.js';
import {
  listRefs,
  readHead,
  readRef,
  resolveRevision,
  writeRef,
  writeSymbolicHead
} from '../refs/head.js';
import { openRepository } from '../repository/locator.js';
import { countCommitsExclusive, findCommonAncestor, isAncestor } from './ancestors.js';

const BRANCH_NAME_REGEX = /^[A-Za-z0-9._/-]+$/;

/**
 * Validate a branch name against safety and ref-path rules.
 *
 * @param {string} name
 * @returns {string}
 */
export function validateBranchName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name === 'HEAD' ||
    !BRANCH_NAME_REGEX.test(name) ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.startsWith('.') ||
    name.endsWith('.lock') ||
    name.includes('..') ||
    name.includes('//')
  ) {
    throw new BranchForgeError(`Invalid branch name: "${name}"`, {
      code: 'INVALID_BRANCH_NAME',
      hint: 'Use letters, digits, ".", "_", "-", or "/" without leading ".", "..", "//", or ".lock".'
    });
  }
  return name;
}

/**
 * List all local branches with current HEAD indicator and latest commit summary.
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function listBranches(startDir = process.cwd()) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const { branches } = await listRefs(forgeDir);

  const enriched = [];
  for (const branch of branches) {
    const commit = await objectStore.readCommit(branch.hash);
    enriched.push({
      name: branch.name,
      hash: branch.hash,
      shortHash: branch.hash.slice(0, 7),
      current: head.symbolic && head.branch === branch.name,
      subject: commit.message.split('\n')[0],
      timestamp: commit.timestamp
    });
  }

  enriched.sort((a, b) => a.name.localeCompare(b.name));

  return {
    repoRoot,
    headBranch: head.branch,
    detached: !head.symbolic,
    headHash: head.hash,
    branches: enriched
  };
}

/**
 * Create a new local branch pointing to `startPoint` (defaults to `HEAD`).
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} name
 * @param {string} [startPoint='HEAD']
 */
export async function createBranch(startDir = process.cwd(), name, startPoint = 'HEAD') {
  validateBranchName(name);
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);

  return withRepoOperationLock(forgeDir, `branch:create:${name}`, async () => {
    const refPath = `${REFS_DIR}/${HEADS_DIR}/${name}`;
    const existing = await readRef(forgeDir, refPath);
    if (existing) {
      throw new BranchForgeError(`Branch "${name}" already exists.`, {
        code: 'BRANCH_EXISTS',
        hint: `Switch to it with "forge checkout ${name}" or choose another name.`
      });
    }

    const targetHash = await resolveRevision(forgeDir, objectStore, startPoint);
    if (!targetHash) {
      throw new BranchForgeError(`Cannot create branch "${name}": HEAD has no commits yet.`, {
        code: 'UNBORN_HEAD',
        hint: 'Create an initial commit with "forge add ." and "forge commit -m ..." first.'
      });
    }

    // Verify target is a valid commit object
    await objectStore.readCommit(targetHash);
    await writeRef(forgeDir, refPath, targetHash);

    return {
      repoRoot,
      name,
      ref: refPath,
      hash: targetHash,
      shortHash: targetHash.slice(0, 7)
    };
  });
}

/**
 * Rename an existing branch atomically and update HEAD if currently on `oldName`.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} oldName
 * @param {string} newName
 */
export async function renameBranch(startDir = process.cwd(), oldName, newName) {
  validateBranchName(oldName);
  validateBranchName(newName);

  const { repoRoot, forgeDir } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, `branch:rename:${oldName}`, async () => {
  await requireNoMerge(forgeDir);
    const oldRefPath = `${REFS_DIR}/${HEADS_DIR}/${oldName}`;
    const newRefPath = `${REFS_DIR}/${HEADS_DIR}/${newName}`;

    const oldHash = await readRef(forgeDir, oldRefPath);
    if (!oldHash) {
      throw new BranchForgeError(`Branch "${oldName}" does not exist.`, {
        code: 'BRANCH_NOT_FOUND'
      });
    }

    if (oldName !== newName && (await readRef(forgeDir, newRefPath))) {
      throw new BranchForgeError(`Branch "${newName}" already exists.`, {
        code: 'BRANCH_EXISTS'
      });
    }

    await writeRef(forgeDir, newRefPath, oldHash);

    const head = await readHead(forgeDir);
    if (head.symbolic && head.branch === oldName) {
      try {
        await writeSymbolicHead(forgeDir, newRefPath);
      } catch (err) {
        if (oldName !== newName) {
          await fs.rm(path.join(forgeDir, newRefPath), { force: true }).catch(() => {});
        }
        throw err;
      }
    }

    if (oldName !== newName) {
      const oldFullPath = path.join(forgeDir, oldRefPath);
      await withLock(oldFullPath, async () => {
        await fs.rm(oldFullPath, { force: true });
      });
    }

    return {
      repoRoot,
      oldName,
      newName,
      hash: oldHash
    };
  });
}

/**
 * Delete a local branch. Prevents deleting the active branch or unmerged
 * branches unless `{ force: true }` is specified.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} name
 * @param {object} [options]
 * @param {boolean} [options.force=false]
 */
export async function deleteBranch(startDir = process.cwd(), name, { force = false } = {}) {
  validateBranchName(name);
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, `branch:delete:${name}`, async () => {
    const head = await readHead(forgeDir);

    if (head.symbolic && head.branch === name) {
      throw new BranchForgeError(`Cannot delete the currently checked-out branch "${name}".`, {
        code: 'CANNOT_DELETE_CURRENT_BRANCH',
        hint: 'Switch to another branch first with "forge checkout <other-branch>".'
      });
    }

    const refPath = `${REFS_DIR}/${HEADS_DIR}/${name}`;
    const targetHash = await readRef(forgeDir, refPath);
    if (!targetHash) {
      throw new BranchForgeError(`Branch "${name}" not found.`, {
        code: 'BRANCH_NOT_FOUND'
      });
    }

    if (!force && head.hash) {
      const merged = await isAncestor(objectStore, targetHash, head.hash);
      if (!merged) {
        throw new BranchForgeError(
          `Branch "${name}" is not fully merged into current HEAD.`,
          {
            code: 'BRANCH_NOT_MERGED',
            hint: `Merge it first or force deletion with "forge branch -D ${name}".`
          }
        );
      }
    }

    const fullPath = path.join(forgeDir, refPath);
    await withLock(fullPath, async () => {
      await fs.rm(fullPath, { force: true });
    });

    return {
      repoRoot,
      deleted: name,
      hash: targetHash,
      shortHash: targetHash.slice(0, 7),
      forced: Boolean(force)
    };
  });
}

/**
 * Compare two revisions/branches (`baseRef` vs `targetRef`), returning
 * common ancestor, ahead/behind counts, fast-forward eligibility, and file diffs.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} baseRef
 * @param {string} targetRef
 */
export async function compareBranches(startDir = process.cwd(), baseRef, targetRef) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const baseHash = await resolveRevision(forgeDir, objectStore, baseRef);
  const targetHash = await resolveRevision(forgeDir, objectStore, targetRef);

  if (!baseHash || !targetHash) {
    throw new BranchForgeError('Both base and target revisions must resolve to valid commits.', {
      code: 'UNBORN_HEAD'
    });
  }

  const mergeBase = await findCommonAncestor(objectStore, baseHash, targetHash);
  const ahead = await countCommitsExclusive(objectStore, targetHash, baseHash);
  const behind = await countCommitsExclusive(objectStore, baseHash, targetHash);

  const baseCommit = await objectStore.readCommit(baseHash);
  const targetCommit = await objectStore.readCommit(targetHash);
  const baseFiles = await flattenTree(objectStore, baseCommit.tree);
  const targetFiles = await flattenTree(objectStore, targetCommit.tree);

  const added = [];
  const modified = [];
  const deleted = [];

  for (const [filePath, entry] of targetFiles.entries()) {
    const prev = baseFiles.get(filePath);
    if (!prev) added.push(filePath);
    else if (prev.hash !== entry.hash || prev.mode !== entry.mode) modified.push(filePath);
  }
  for (const prevPath of baseFiles.keys()) {
    if (!targetFiles.has(prevPath)) deleted.push(prevPath);
  }

  return {
    repoRoot,
    baseRef,
    targetRef,
    baseHash,
    targetHash,
    mergeBase,
    ahead,
    behind,
    fastForwardPossible: mergeBase === baseHash,
    files: { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() }
  };
}
