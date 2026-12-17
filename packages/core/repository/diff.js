import fs from 'node:fs/promises';
import path from 'node:path';
import { OBJECT_TYPES, BranchForgeError } from '@branchforge/shared';
import { diffBuffers } from '@branchforge/diff-engine';
import { flattenTree } from '../commits/treeBuilder.js';
import { toPosixPath } from '../filesystem/walker.js';
import { readIndex } from '../index/indexStore.js';
import { readHead, resolveRevision } from '../refs/head.js';
import { openRepository } from './locator.js';

function matchesFilter(filePath, normalizedFilters) {
  if (!normalizedFilters || normalizedFilters.length === 0) return true;
  return normalizedFilters.some(
    (f) => f === '' || f === '.' || filePath === f || filePath.startsWith(`${f}/`)
  );
}

async function diffEntryMaps(
  oldMap,
  newMap,
  readOldBuffer,
  readNewBuffer,
  { filters = [], algorithm = 'myers', contextLines = 3 } = {}
) {
  const allPaths = new Set([...oldMap.keys(), ...newMap.keys()]);
  const sortedPaths = [...allPaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const files = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const filePath of sortedPaths) {
    if (!matchesFilter(filePath, filters)) continue;

    const oldEntry = oldMap.get(filePath) || null;
    const newEntry = newMap.get(filePath) || null;

    let status = 'modified';
    if (!oldEntry && newEntry) status = 'added';
    else if (oldEntry && !newEntry) status = 'deleted';
    else if (oldEntry && newEntry && oldEntry.hash && newEntry.hash && oldEntry.hash === newEntry.hash) {
      continue;
    }

    const oldBuf = oldEntry ? await readOldBuffer(oldEntry) : null;
    const newBuf = newEntry ? await readNewBuffer(newEntry) : null;

    const result = diffBuffers(oldBuf, newBuf, {
      filePath,
      status,
      algorithm,
      contextLines
    });

    if (result.changed) {
      files.push(result);
      totalAdditions += result.additions;
      totalDeletions += result.deletions;
    }
  }

  return {
    files,
    summary: {
      filesChanged: files.length,
      additions: totalAdditions,
      deletions: totalDeletions
    }
  };
}

/**
 * Compute working-tree diff (`index` vs working files) or staged diff (`HEAD` vs `index`).
 *
 * @param {string} [startDir=process.cwd()]
 * @param {object} [options]
 * @param {boolean} [options.staged=false]
 * @param {string[]} [options.paths=[]]
 * @param {'myers'|'lcs'} [options.algorithm='myers']
 * @param {number} [options.contextLines=3]
 */
export async function getWorkingDiff(startDir = process.cwd(), options = {}) {
  const { staged = false, paths = [], algorithm = 'myers', contextLines = 3 } = options;
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const index = await readIndex(forgeDir);

  const filters = paths.map((p) => toPosixPath(path.relative(repoRoot, path.resolve(startDir, p))));
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));

  if (staged) {
    let headMap = new Map();
    if (head.hash) {
      const headCommit = await objectStore.readCommit(head.hash);
      headMap = await flattenTree(objectStore, headCommit.tree);
    }

    const diff = await diffEntryMaps(
      headMap,
      indexMap,
      (entry) => objectStore.readBlob(entry.hash),
      (entry) => objectStore.readBlob(entry.hash),
      { filters, algorithm, contextLines }
    );

    return { repoRoot, mode: 'staged', ...diff };
  }

  // Unstaged: index vs working tree
  const workingMap = new Map();
  for (const entry of index.entries) {
    if (!matchesFilter(entry.path, filters)) continue;
    const fullPath = path.join(repoRoot, entry.path);
    try {
      const bytes = await fs.readFile(fullPath);
      const workHash = objectStore.hashObject(OBJECT_TYPES.BLOB, bytes);
      workingMap.set(entry.path, { path: entry.path, hash: workHash, bytes });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const diff = await diffEntryMaps(
    indexMap,
    workingMap,
    (entry) => objectStore.readBlob(entry.hash),
    async (entry) => entry.bytes,
    { filters, algorithm, contextLines }
  );

  return { repoRoot, mode: 'working', ...diff };
}

/**
 * Show commit metadata and its file-by-file diff against its first parent
 * (or against an empty tree for the root commit).
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} [revision='HEAD']
 * @param {object} [options]
 * @param {'myers'|'lcs'} [options.algorithm='myers']
 * @param {number} [options.contextLines=3]
 */
export async function showCommit(startDir = process.cwd(), revision = 'HEAD', options = {}) {
  const { algorithm = 'myers', contextLines = 3 } = options;
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);

  let hash = await resolveRevision(forgeDir, objectStore, revision);
  if (!hash) {
    throw new BranchForgeError(`Revision "${revision}" does not point to any commit.`, {
      code: 'UNBORN_HEAD'
    });
  }

  let obj = await objectStore.readObject(hash);
  if (obj.type === OBJECT_TYPES.TAG) {
    const tag = await objectStore.readTag(hash);
    hash = tag.object;
    obj = await objectStore.readObject(hash);
  }

  if (obj.type !== OBJECT_TYPES.COMMIT) {
    throw new BranchForgeError(`Object ${hash} is a ${obj.type}; use "forge inspect ${hash.slice(0, 8)}" to inspect non-commits.`, {
      code: 'TYPE_MISMATCH'
    });
  }

  const commit = await objectStore.readCommit(hash);
  const currentTree = await flattenTree(objectStore, commit.tree);

  let parentTree = new Map();
  if (commit.parents.length > 0) {
    const parentCommit = await objectStore.readCommit(commit.parents[0]);
    parentTree = await flattenTree(objectStore, parentCommit.tree);
  }

  const diff = await diffEntryMaps(
    parentTree,
    currentTree,
    (entry) => objectStore.readBlob(entry.hash),
    (entry) => objectStore.readBlob(entry.hash),
    { algorithm, contextLines }
  );

  return {
    repoRoot,
    hash,
    shortHash: hash.slice(0, 7),
    ...commit,
    ...diff
  };
}
