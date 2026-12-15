import fs from 'node:fs/promises';
import path from 'node:path';
import { loadIgnoreMatcher } from './ignore.js';

/**
 * Normalize a relative file path to POSIX forward slashes for deterministic
 * cross-platform index and tree entries (Windows, Linux, macOS).
 *
 * @param {string} relPath
 * @returns {string}
 */
export function toPosixPath(relPath) {
  return relPath.split(path.sep).join('/');
}

/**
 * Walk the repository working directory and collect tracked-eligible files.
 * Ignored files (including `.forge/` and `.forgeignore` matches) can optionally
 * be returned separately.
 *
 * @param {string} repoRoot
 * @param {object} [options]
 * @param {boolean} [options.includeIgnored=false]
 * @returns {Promise<{ files: Array<{ path: string, size: number, mtimeMs: number, mode: string }>, ignored: string[] }>}
 */
export async function scanWorkingTree(repoRoot, { includeIgnored = false } = {}) {
  const matcher = await loadIgnoreMatcher(repoRoot);
  const files = [];
  const ignored = [];

  async function walk(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = toPosixPath(path.relative(repoRoot, fullPath));
      const isDir = entry.isDirectory();

      if (relPath === '.forge' || relPath.startsWith('.forge/')) {
        continue;
      }

      if (matcher.isIgnored(relPath, isDir)) {
        if (includeIgnored) {
          ignored.push(isDir ? `${relPath}/` : relPath);
        }
        continue;
      }

      if (isDir) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const stat = await fs.stat(fullPath);
        const mode = (stat.mode & 0o111) !== 0 ? '100755' : '100644';
        files.push({
          path: relPath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          mode
        });
      }
    }
  }

  await walk(repoRoot);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, ignored };
}
