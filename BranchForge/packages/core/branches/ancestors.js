/**
 * Traverse all commits reachable from `startHash` using BFS and record
 * the shortest hop distance from `startHash` to each ancestor.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string|null} startHash
 * @returns {Promise<Map<string, number>>}
 */
export async function collectAncestors(objectStore, startHash) {
  const distances = new Map();
  if (!startHash) return distances;

  const queue = [{ hash: startHash, dist: 0 }];
  distances.set(startHash, 0);

  let cursor = 0;
  while (cursor < queue.length) {
    const { hash, dist } = queue[cursor++];
    const commit = await objectStore.readCommit(hash);
    for (const parentHash of commit.parents) {
      if (!distances.has(parentHash)) {
        distances.set(parentHash, dist + 1);
        queue.push({ hash: parentHash, dist: dist + 1 });
      }
    }
  }

  return distances;
}

/**
 * Determine whether `candidateAncestor` is an ancestor of `descendant`.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string} candidateAncestor
 * @param {string} descendant
 * @returns {Promise<boolean>}
 */
export async function isAncestor(objectStore, candidateAncestor, descendant) {
  if (!candidateAncestor || !descendant) return false;
  if (candidateAncestor === descendant) return true;

  const visited = new Set([descendant]);
  const queue = [descendant];
  let cursor = 0;

  while (cursor < queue.length) {
    const current = queue[cursor++];
    const commit = await objectStore.readCommit(current);
    for (const parentHash of commit.parents) {
      if (parentHash === candidateAncestor) return true;
      if (!visited.has(parentHash)) {
        visited.add(parentHash);
        queue.push(parentHash);
      }
    }
  }

  return false;
}

/**
 * Find the Lowest Common Ancestor (merge base) of two commits in a DAG.
 * When multiple LCAs exist (criss-cross merges), selects the one with minimal
 * combined distance from both tips (tie-broken deterministically by hash).
 * Returns null when the two histories have no shared ancestor.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string} commitA
 * @param {string} commitB
 * @returns {Promise<string|null>}
 */
export async function findCommonAncestor(objectStore, commitA, commitB) {
  if (!commitA || !commitB) return null;
  if (commitA === commitB) return commitA;

  const ancestorsA = await collectAncestors(objectStore, commitA);
  const ancestorsB = await collectAncestors(objectStore, commitB);

  const common = [];
  for (const [hash, distA] of ancestorsA.entries()) {
    if (ancestorsB.has(hash)) {
      common.push({
        hash,
        distA,
        distB: ancestorsB.get(hash),
        totalDist: distA + ancestorsB.get(hash)
      });
    }
  }

  if (common.length === 0) return null;

  // Filter out ancestors that are strictly behind another common ancestor
  const commonSet = new Set(common.map((c) => c.hash));
  const redundant = new Set();

  for (const candidate of common) {
    const commit = await objectStore.readCommit(candidate.hash);
    for (const parentHash of commit.parents) {
      if (commonSet.has(parentHash)) {
        redundant.add(parentHash);
      }
    }
  }

  const lcas = common.filter((c) => !redundant.has(c.hash));
  lcas.sort((x, y) => {
    if (x.totalDist !== y.totalDist) return x.totalDist - y.totalDist;
    return x.hash < y.hash ? -1 : x.hash > y.hash ? 1 : 0;
  });

  return lcas[0].hash;
}

/**
 * Count commits reachable from `tipHash` that are not reachable from `excludeHash`.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string|null} tipHash
 * @param {string|null} excludeHash
 * @returns {Promise<number>}
 */
export async function countCommitsExclusive(objectStore, tipHash, excludeHash) {
  if (!tipHash) return 0;
  const excluded = await collectAncestors(objectStore, excludeHash);
  if (excluded.has(tipHash)) return 0;

  const visited = new Set([tipHash]);
  const queue = [tipHash];
  let cursor = 0;

  while (cursor < queue.length) {
    const current = queue[cursor++];
    const commit = await objectStore.readCommit(current);
    for (const parentHash of commit.parents) {
      if (!excluded.has(parentHash) && !visited.has(parentHash)) {
        visited.add(parentHash);
        queue.push(parentHash);
      }
    }
  }

  return visited.size;
}
