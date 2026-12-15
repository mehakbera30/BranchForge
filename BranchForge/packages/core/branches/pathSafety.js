import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Return all proper directory ancestor prefixes for a normalized POSIX repo path.
 * E.g. "a/b/c.txt" -> ["a", "a/b"].
 *
 * @param {string} filePath
 * @returns {string[]}
 */
export function getAncestorPrefixes(filePath) {
  const parts = filePath.split('/');
  const prefixes = [];
  for (let i = 1; i < parts.length; i += 1) {
    prefixes.push(parts.slice(0, i).join('/'));
  }
  return prefixes;
}

/**
 * Inspect disk entry kind without following symlinks.
 *
 * @param {string} fullPath
 * @returns {Promise<'file'|'dir'|'other'|null>}
 */
export async function getPathKind(fullPath) {
  try {
    const stat = await fs.lstat(fullPath);
    if (stat.isFile()) return 'file';
    if (stat.isDirectory()) return 'dir';
    return 'other';
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/**
 * Recursively collect normalized repo-relative paths of all files under `dirPath`.
 *
 * @param {string} dirPath
 * @param {string} prefixRel
 * @param {string[]} [out=[]]
 * @returns {Promise<string[]>}
 */
export async function collectFilesUnderDir(dirPath, prefixRel, out = []) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.forge') continue;
    const full = path.join(dirPath, entry.name);
    const rel = prefixRel ? `${prefixRel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectFilesUnderDir(full, rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

/**
 * Remove empty parent directories between `filePath` and `repoRoot`.
 *
 * @param {string} repoRoot
 * @param {string} filePath
 */
export async function pruneEmptyParents(repoRoot, filePath) {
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
 * Detect untracked file overwrites and file-versus-directory collisions before mutating
 * the working tree during a merge (both fast-forward and three-way).
 *
 * @param {object} params
 * @param {string} params.repoRoot
 * @param {Map<string, object>} params.currentFiles Files tracked in current HEAD
 * @param {Iterable<{ path: string }>} params.plannedEntries Target/merged file entries to write
 * @param {Set<string>} params.plannedDeleteSet Paths being removed from working tree by the merge
 * @param {Set<string>} params.workingSet Current non-ignored files scanned from working tree
 * @returns {Promise<Array<{ path: string, reason: string }>>}
 */
export async function detectMergeWorktreeCollisions({
  repoRoot,
  currentFiles,
  plannedEntries,
  plannedDeleteSet,
  workingSet
}) {
  const conflicts = [];
  const seen = new Set();
  const pushConflict = (filePath, reason) => {
    const key = `${filePath}:${reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push({ path: filePath, reason });
  };

  const entryPathSet = new Set();
  const entriesList = [];
  for (const entry of plannedEntries) {
    entryPathSet.add(entry.path);
    entriesList.push(entry);
  }

  for (const entry of entriesList) {
    const filePath = entry.path;

    // 1. Target/merged entry overlaps as both file and directory within planned tree
    for (const prefix of getAncestorPrefixes(filePath)) {
      if (entryPathSet.has(prefix)) {
        pushConflict(filePath, `file-versus-directory collision with "${prefix}"`);
      }

      // 2. Existing file on disk obstructs creating ancestor directory for `filePath`
      if (!plannedDeleteSet.has(prefix)) {
        const prefixKind = await getPathKind(path.join(repoRoot, prefix));
        if (workingSet.has(prefix) || prefixKind === 'file') {
          pushConflict(prefix, 'untracked working file obstructs directory path');
        }
      }
    }

    // 3. Untracked file or blocking directory on disk at `filePath` (absent from currentFiles)
    if (!currentFiles.has(filePath)) {
      const destPath = path.join(repoRoot, filePath);
      const diskKind = await getPathKind(destPath);
      if (workingSet.has(filePath) || diskKind === 'file') {
        pushConflict(filePath, 'untracked working tree file would be overwritten by merge');
      } else if (diskKind === 'dir') {
        const children = await collectFilesUnderDir(destPath, filePath);
        const hasBlockingChild = children.some((childPath) => !plannedDeleteSet.has(childPath));
        if (hasBlockingChild || children.length === 0) {
          pushConflict(filePath, 'working directory obstructs incoming file path');
        }
      }
    }
  }

  // 4. Deleting a tracked file whose disk path is unexpectedly an actual directory
  for (const delPath of plannedDeleteSet) {
    const diskKind = await getPathKind(path.join(repoRoot, delPath));
    if (diskKind === 'dir') {
      pushConflict(delPath, 'directory exists at tracked file deletion path');
    }
  }

  return conflicts;
}
