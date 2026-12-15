import { OBJECT_TYPES, BranchForgeError } from '@branchforge/shared';

/**
 * Collect all object hashes reachable from `wantHashes`, stopping at any
 * commit (or object) reachable from `haveHashes`.
 * Returns hashes in dependency order (blobs -> trees -> commits -> tags)
 * so receivers can store and verify dependencies before parent objects.
 *
 * @param {object} objectStore
 * @param {string[]} wantHashes
 * @param {string[]} [haveHashes=[]]
 * @returns {Promise<string[]>}
 */
export async function collectReachableObjects(objectStore, wantHashes, haveHashes = []) {
  const stopSet = new Set();

  // First mark all commits/objects known to exist on the receiver
  async function markKnown(hash) {
    if (!hash || stopSet.has(hash)) return;
    if (!(await objectStore.exists(hash))) return;
    stopSet.add(hash);

    const obj = await objectStore.readObject(hash);
    if (obj.type === OBJECT_TYPES.COMMIT) {
      const commit = await objectStore.readCommit(hash);
      await markKnown(commit.tree);
      for (const p of commit.parents) await markKnown(p);
    } else if (obj.type === OBJECT_TYPES.TREE) {
      const entries = await objectStore.readTree(hash);
      for (const entry of entries) await markKnown(entry.hash);
    } else if (obj.type === OBJECT_TYPES.TAG) {
      const tag = await objectStore.readTag(hash);
      await markKnown(tag.object);
    }
  }

  for (const h of haveHashes) {
    await markKnown(h);
  }

  const visited = new Set();
  const ordered = [];

  async function visit(hash) {
    if (!hash || stopSet.has(hash) || visited.has(hash)) return;
    visited.add(hash);

    const obj = await objectStore.readObject(hash);
    if (obj.type === OBJECT_TYPES.COMMIT) {
      const commit = await objectStore.readCommit(hash);
      for (const p of commit.parents) await visit(p);
      await visit(commit.tree);
    } else if (obj.type === OBJECT_TYPES.TREE) {
      const entries = await objectStore.readTree(hash);
      for (const entry of entries) await visit(entry.hash);
    } else if (obj.type === OBJECT_TYPES.TAG) {
      const tag = await objectStore.readTag(hash);
      await visit(tag.object);
    }

    ordered.push(hash);
  }

  for (const w of wantHashes) {
    await visit(w);
  }

  return ordered;
}

/**
 * Verify cryptographic integrity and full transitive reachability of `rootHash`.
 * Throws if any reachable blob, tree, parent commit, or tag target is missing or corrupt.
 *
 * @param {object} objectStore
 * @param {string} rootHash
 * @param {Set<string>} [verifiedCache]
 */
export async function verifyObjectClosure(objectStore, rootHash, verifiedCache = new Set()) {
  const stack = [rootHash];

  while (stack.length > 0) {
    const hash = stack.pop();
    if (!hash || verifiedCache.has(hash)) continue;

    const obj = await objectStore.readObject(hash);
    verifiedCache.add(hash);

    if (obj.type === OBJECT_TYPES.TREE) {
      const entries = await objectStore.readTree(hash);
      for (const entry of entries) stack.push(entry.hash);
    } else if (obj.type === OBJECT_TYPES.COMMIT) {
      const commit = await objectStore.readCommit(hash);
      stack.push(commit.tree);
      for (const parentHash of commit.parents) stack.push(parentHash);
    } else if (obj.type === OBJECT_TYPES.TAG) {
      const tag = await objectStore.readTag(hash);
      stack.push(tag.object);
    }
  }
}

/**
 * Determine whether updating `oldHash` -> `newHash` is a valid fast-forward.
 * Creating a new ref (`!oldHash`) is always a fast-forward.
 *
 * @param {object} objectStore
 * @param {string|null} oldHash
 * @param {string} newHash
 * @returns {Promise<boolean>}
 */
export async function isFastForwardUpdate(objectStore, oldHash, newHash) {
  if (!oldHash) return true;
  if (oldHash === newHash) return true;

  const visited = new Set([newHash]);
  const queue = [newHash];
  let cursor = 0;

  while (cursor < queue.length) {
    const current = queue[cursor++];
    const obj = await objectStore.readObject(current);
    if (obj.type !== OBJECT_TYPES.COMMIT) {
      throw new BranchForgeError(`Expected commit object during fast-forward check, got ${obj.type}.`, {
        code: 'TYPE_MISMATCH'
      });
    }
    const commit = await objectStore.readCommit(current);
    for (const parent of commit.parents) {
      if (parent === oldHash) return true;
      if (!visited.has(parent)) {
        visited.add(parent);
        queue.push(parent);
      }
    }
  }

  return false;
}
