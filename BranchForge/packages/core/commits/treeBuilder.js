import { OBJECT_TYPES } from '@branchforge/shared';

/**
 * Recursively build nested tree objects from flat index entries (`a/b/c.js`).
 * Subtrees with identical contents reuse existing tree objects automatically.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {Array<{ path: string, mode: string, hash: string }>} indexEntries
 * @returns {Promise<{ rootTreeHash: string, treesCreated: number, treesReused: number }>}
 */
export async function buildTreeFromIndex(objectStore, indexEntries) {
  const rootNode = { files: [], subdirs: new Map() };

  for (const entry of indexEntries) {
    const parts = entry.path.split('/');
    let current = rootNode;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const dirName = parts[i];
      if (!current.subdirs.has(dirName)) {
        current.subdirs.set(dirName, { files: [], subdirs: new Map() });
      }
      current = current.subdirs.get(dirName);
    }
    current.files.push({
      name: parts[parts.length - 1],
      mode: entry.mode || '100644',
      type: OBJECT_TYPES.BLOB,
      hash: entry.hash
    });
  }

  let treesCreated = 0;
  let treesReused = 0;

  async function writeNode(node) {
    const entries = [...node.files];

    for (const [dirName, childNode] of node.subdirs.entries()) {
      const childTreeHash = await writeNode(childNode);
      entries.push({
        name: dirName,
        mode: '040000',
        type: OBJECT_TYPES.TREE,
        hash: childTreeHash
      });
    }

    const result = await objectStore.writeTree(entries);
    if (result.reused) treesReused += 1;
    else treesCreated += 1;
    return result.hash;
  }

  const rootTreeHash = await writeNode(rootNode);
  return { rootTreeHash, treesCreated, treesReused };
}

/**
 * Recursively flatten a tree object into a Map keyed by POSIX file path.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string|null} treeHash
 * @param {string} [prefix='']
 * @returns {Promise<Map<string, { path: string, mode: string, hash: string }>>}
 */
export async function flattenTree(objectStore, treeHash, prefix = '') {
  const result = new Map();
  if (!treeHash) return result;

  const entries = await objectStore.readTree(treeHash);
  for (const entry of entries) {
    const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.type === OBJECT_TYPES.TREE) {
      const subMap = await flattenTree(objectStore, entry.hash, fullPath);
      for (const [subPath, subEntry] of subMap.entries()) {
        result.set(subPath, subEntry);
      }
    } else {
      result.set(fullPath, {
        path: fullPath,
        mode: entry.mode,
        hash: entry.hash
      });
    }
  }
  return result;
}
