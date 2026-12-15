import fs from 'node:fs/promises';
import path from 'node:path';
import { INDEX_FILE, INDEX_VERSION, BranchForgeError } from '@branchforge/shared';
import { withLock, writeFileAtomic } from '../filesystem/atomic.js';

/**
 * Create an empty index structure.
 */
export function createEmptyIndex() {
  return {
    version: INDEX_VERSION,
    entries: []
  };
}

/**
 * Read the staging index from `.forge/index`.
 *
 * @param {string} forgeDir
 * @returns {Promise<{ version: number, entries: Array<{ path: string, mode: string, hash: string, size: number, mtimeMs: number }> }>}
 */
export async function readIndex(forgeDir) {
  const indexPath = path.join(forgeDir, INDEX_FILE);
  try {
    const raw = await fs.readFile(indexPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.entries)) {
      throw new BranchForgeError('Corrupt index format: missing entries array.', {
        code: 'CORRUPT_INDEX'
      });
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return createEmptyIndex();
    }
    if (error instanceof BranchForgeError) throw error;
    throw new BranchForgeError(`Failed to parse .forge/index: ${error.message}`, {
      code: 'CORRUPT_INDEX',
      cause: error
    });
  }
}

/**
 * Persist the staging index atomically under an exclusive lock, keeping
 * entries deterministically sorted by POSIX path.
 *
 * @param {string} forgeDir
 * @param {{ version?: number, entries: Array<object> }} indexData
 */
export async function writeIndex(forgeDir, indexData) {
  const indexPath = path.join(forgeDir, INDEX_FILE);
  const sortedEntries = [...(indexData.entries || [])].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  );

  const payload = JSON.stringify(
    {
      version: indexData.version ?? INDEX_VERSION,
      entries: sortedEntries
    },
    null,
    2
  );

  await withLock(indexPath, async () => {
    await writeFileAtomic(indexPath, `${payload}\n`);
  });
}
