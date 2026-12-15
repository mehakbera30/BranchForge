import fs from 'node:fs/promises';
import path from 'node:path';
import { FORGE_DIR, OBJECTS_DIR, NotARepositoryError } from '@branchforge/shared';
import { ObjectStore } from '../objects/store.js';

/**
 * Walk upward from `startDir` to locate the nearest `.forge` directory.
 *
 * @param {string} [startDir=process.cwd()]
 * @returns {Promise<string>} Absolute path to the repository root
 */
export async function findRepositoryRoot(startDir = process.cwd()) {
  let current = path.resolve(startDir);

  while (true) {
    const candidate = path.join(current, FORGE_DIR);
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        return current;
      }
    } catch {
      // Continue walking upward
    }

    const parent = path.dirname(current);
    if (parent === current) {
      throw new NotARepositoryError(path.resolve(startDir));
    }
    current = parent;
  }
}

/**
 * Open an existing BranchForge repository from any directory inside it.
 *
 * @param {string} [startDir=process.cwd()]
 * @returns {Promise<{ repoRoot: string, forgeDir: string, objectStore: ObjectStore }>}
 */
export async function openRepository(startDir = process.cwd()) {
  const repoRoot = await findRepositoryRoot(startDir);
  const forgeDir = path.join(repoRoot, FORGE_DIR);
  const objectStore = new ObjectStore(path.join(forgeDir, OBJECTS_DIR));
  return { repoRoot, forgeDir, objectStore };
}
