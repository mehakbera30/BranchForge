import { listRefs, readHead, resolveRevision } from '../refs/head.js';
import { openRepository } from '../repository/locator.js';

/**
 * Traverse commit history starting from `rev` (default `HEAD`) in reverse
 * chronological DAG order, returning commit metadata, branch/tag decorations,
 * and optional ASCII graph prefixes.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {object} [options]
 * @param {string} [options.rev='HEAD']
 * @param {number} [options.limit=50]
 * @returns {Promise<{
 *   repoRoot: string,
 *   unborn: boolean,
 *   commits: Array<{
 *     hash: string,
 *     shortHash: string,
 *     tree: string,
 *     parents: string[],
 *     author: string,
 *     timestamp: string,
 *     message: string,
 *     refs: string[],
 *     graphPrefix: string
 *   }>
 * }>}
 */
export async function getCommitLog(startDir = process.cwd(), { rev = 'HEAD', limit = 50 } = {}) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const startHash = await resolveRevision(forgeDir, objectStore, rev);

  if (!startHash) {
    return { repoRoot, unborn: true, commits: [] };
  }

  const head = await readHead(forgeDir);
  const { branches, tags } = await listRefs(forgeDir);

  const refsByHash = new Map();
  const addLabel = (hash, label) => {
    if (!refsByHash.has(hash)) refsByHash.set(hash, []);
    refsByHash.get(hash).push(label);
  };

  if (head.hash) {
    addLabel(head.hash, head.symbolic && head.branch ? `HEAD -> ${head.branch}` : 'HEAD');
  }
  for (const branch of branches) {
    if (!(head.symbolic && head.branch === branch.name && head.hash === branch.hash)) {
      addLabel(branch.hash, branch.name);
    }
  }
  for (const tag of tags) {
    addLabel(tag.hash, `tag: ${tag.name}`);
  }

  // Priority-ordered DAG traversal (newest timestamp first)
  const visited = new Set();
  const frontier = [];
  const loaded = new Map();

  async function enqueue(hash) {
    if (visited.has(hash) || loaded.has(hash)) return;
    const commit = await objectStore.readCommit(hash);
    loaded.set(hash, {
      hash,
      ...commit,
      timeMs: Date.parse(commit.timestamp) || 0
    });
    frontier.push(loaded.get(hash));
  }

  await enqueue(startHash);

  const ordered = [];
  while (frontier.length > 0 && ordered.length < limit) {
    frontier.sort((a, b) => b.timeMs - a.timeMs);
    const current = frontier.shift();
    if (visited.has(current.hash)) continue;
    visited.add(current.hash);

    ordered.push(current);

    for (const parentHash of current.parents) {
      await enqueue(parentHash);
    }
  }

  // Build simple lane-tracking ASCII graph prefixes
  let activeLanes = [];
  const commits = ordered.map((commit) => {
    let laneIdx = activeLanes.indexOf(commit.hash);
    if (laneIdx === -1) {
      activeLanes.push(commit.hash);
      laneIdx = activeLanes.length - 1;
    }

    const rowCells = activeLanes.map((_, idx) => (idx === laneIdx ? '*' : '|'));
    const graphPrefix = rowCells.join(' ');

    // Update lanes for parents: replace current lane with first parent (or drop), append extra parents
    const nextLanes = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (i === laneIdx) {
        if (commit.parents.length > 0) {
          if (!nextLanes.includes(commit.parents[0])) {
            nextLanes.push(commit.parents[0]);
          }
          for (let p = 1; p < commit.parents.length; p += 1) {
            if (!nextLanes.includes(commit.parents[p])) {
              nextLanes.push(commit.parents[p]);
            }
          }
        }
      } else if (!nextLanes.includes(activeLanes[i])) {
        nextLanes.push(activeLanes[i]);
      }
    }
    activeLanes = nextLanes;

    return {
      hash: commit.hash,
      shortHash: commit.hash.slice(0, 7),
      tree: commit.tree,
      parents: commit.parents,
      author: commit.author,
      timestamp: commit.timestamp,
      message: commit.message,
      refs: refsByHash.get(commit.hash) || [],
      graphPrefix
    };
  });

  return {
    repoRoot,
    unborn: false,
    commits
  };
}
