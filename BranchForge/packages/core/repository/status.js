import fs from 'node:fs/promises';
import path from 'node:path';
import { OBJECT_TYPES } from '@branchforge/shared';
import { flattenTree } from '../commits/treeBuilder.js';
import { scanWorkingTree } from '../filesystem/walker.js';
import { readIndex } from '../index/indexStore.js';
import { readHead } from '../refs/head.js';
import { openRepository } from './locator.js';

/**
 * Compute working tree, index, and HEAD status for a BranchForge repository.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {object} [options]
 * @param {boolean} [options.includeIgnored=false]
 * @returns {Promise<{
 *   repoRoot: string,
 *   branch: string|null,
 *   headHash: string|null,
 *   detached: boolean,
 *   unborn: boolean,
 *   staged: Array<{ path: string, status: string }>,
 *   unstaged: Array<{ path: string, status: string }>,
 *   untracked: string[],
 *   ignored: string[],
 *   clean: boolean
 * }>}
 */
export async function getRepositoryStatus(startDir = process.cwd(), { includeIgnored = false } = {}) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const index = await readIndex(forgeDir);
  const { files, ignored } = await scanWorkingTree(repoRoot, { includeIgnored });

  const workingMap = new Map(files.map((file) => [file.path, file]));
  const indexMap = new Map(index.entries.map((entry) => [entry.path, entry]));

  const staged = [];
  const unstaged = [];
  const untracked = [];

  let headEntries = new Map();
  if (head.hash) {
    const headCommit = await objectStore.readCommit(head.hash);
    headEntries = await flattenTree(objectStore, headCommit.tree);
  }

  // Compare HEAD tree vs Index for staged changes
  for (const entry of index.entries) {
    const headEntry = headEntries.get(entry.path);
    if (!headEntry) {
      staged.push({ path: entry.path, status: 'added' });
    } else if (headEntry.hash !== entry.hash || headEntry.mode !== entry.mode) {
      staged.push({ path: entry.path, status: 'modified' });
    }

    // Compare Index vs Working Tree for unstaged changes
    const workFile = workingMap.get(entry.path);
    if (!workFile) {
      unstaged.push({ path: entry.path, status: 'deleted' });
      continue;
    }

    const content = await fs.readFile(path.join(repoRoot, entry.path));
    const currentHash = objectStore.hashObject(OBJECT_TYPES.BLOB, content);
    if (currentHash !== entry.hash) {
      unstaged.push({ path: entry.path, status: 'modified' });
    }
  }

  for (const headPath of headEntries.keys()) {
    if (!indexMap.has(headPath)) {
      staged.push({ path: headPath, status: 'deleted' });
    }
  }

  staged.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const file of files) {
    if (!indexMap.has(file.path)) {
      untracked.push(file.path);
    }
  }

  return {
    repoRoot,
    branch: head.branch,
    headHash: head.hash,
    detached: !head.symbolic,
    unborn: head.hash === null,
    staged,
    unstaged,
    untracked,
    ignored,
    clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0
  };
}
