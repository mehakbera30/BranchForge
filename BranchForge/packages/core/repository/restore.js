import fs from 'node:fs/promises';
import path from 'node:path';
import { BranchForgeError } from '@branchforge/shared';
import { flattenTree } from '../commits/treeBuilder.js';
import { writeFileAtomic } from '../filesystem/atomic.js';
import { toPosixPath } from '../filesystem/walker.js';
import { readIndex, writeIndex } from '../index/indexStore.js';
import { readHead } from '../refs/head.js';
import { openRepository } from './locator.js';

/**
 * Restore working tree files from the staging index, or unstage index entries
 * back to HEAD when `{ staged: true }`.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string[]} targetPaths
 * @param {object} [options]
 * @param {boolean} [options.staged=false]
 * @returns {Promise<{ repoRoot: string, mode: 'working'|'staged', restored: string[], unstagedRemoved: string[] }>}
 */
export async function restorePaths(startDir = process.cwd(), targetPaths, { staged = false } = {}) {
  if (!Array.isArray(targetPaths) || targetPaths.length === 0) {
    throw new BranchForgeError('Specify at least one file path to restore.', {
      code: 'NO_PATHS_SPECIFIED',
      hint: 'Usage: forge restore <file> or forge restore --staged <file>'
    });
  }

  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const index = await readIndex(forgeDir);
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));

  let headEntries = new Map();
  if (staged) {
    const head = await readHead(forgeDir);
    if (head.hash) {
      const headCommit = await objectStore.readCommit(head.hash);
      headEntries = await flattenTree(objectStore, headCommit.tree);
    }
  }

  const restored = [];
  const unstagedRemoved = [];

  for (const rawTarget of targetPaths) {
    const absTarget = path.resolve(startDir, rawTarget);
    const rel = path.relative(repoRoot, absTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new BranchForgeError(`Path "${rawTarget}" is outside repository root.`, {
        code: 'PATH_OUTSIDE_REPO'
      });
    }
    const posixRel = toPosixPath(rel);

    if (staged) {
      const matchedKeys = new Set();
      for (const k of indexMap.keys()) {
        if (posixRel === '' || k === posixRel || k.startsWith(`${posixRel}/`)) {
          matchedKeys.add(k);
        }
      }
      for (const k of headEntries.keys()) {
        if (posixRel === '' || k === posixRel || k.startsWith(`${posixRel}/`)) {
          matchedKeys.add(k);
        }
      }

      if (matchedKeys.size === 0) {
        throw new BranchForgeError(`Pathspec "${rawTarget}" did not match any staged or HEAD files.`, {
          code: 'PATHSPEC_NOT_FOUND'
        });
      }

      for (const key of matchedKeys) {
        const headEntry = headEntries.get(key);
        if (headEntry) {
          indexMap.set(key, {
            path: key,
            mode: headEntry.mode,
            hash: headEntry.hash,
            size: 0,
            mtimeMs: 0
          });
          restored.push(key);
        } else {
          indexMap.delete(key);
          unstagedRemoved.push(key);
        }
      }
    } else {
      const matchingEntries = [];
      for (const entry of indexMap.values()) {
        if (posixRel === '' || entry.path === posixRel || entry.path.startsWith(`${posixRel}/`)) {
          matchingEntries.push(entry);
        }
      }

      if (matchingEntries.length === 0) {
        throw new BranchForgeError(`Pathspec "${rawTarget}" is not tracked in the staging index.`, {
          code: 'PATHSPEC_NOT_FOUND',
          hint: 'Only staged/tracked files can be restored from the index.'
        });
      }

      for (const entry of matchingEntries) {
        const bytes = await objectStore.readBlob(entry.hash);
        const destPath = path.join(repoRoot, entry.path);
        await writeFileAtomic(destPath, bytes);
        if (process.platform !== 'win32' && entry.mode === '100755') {
          await fs.chmod(destPath, 0o755);
        }
        restored.push(entry.path);
      }
    }
  }

  if (staged) {
    await writeIndex(forgeDir, {
      version: index.version,
      entries: [...indexMap.values()]
    });
  }

  restored.sort();
  unstagedRemoved.sort();

  return {
    repoRoot,
    mode: staged ? 'staged' : 'working',
    restored,
    unstagedRemoved
  };
}
