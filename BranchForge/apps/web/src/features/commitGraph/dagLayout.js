export const LANE_COLORS = ['#2DD4BF', '#818CF8', '#3FB950', '#D29922', '#F472B6'];

/**
 * Compute topological left-to-right (X column, Y lane) coordinates for a commit DAG.
 * Parents always appear strictly to the left of their children.
 *
 * @param {Array<{ hash: string, parents?: string[], timestamp?: string, refs?: string[] }>} commits
 */
export function layoutCommitDag(commits) {
  if (!Array.isArray(commits) || commits.length === 0) {
    return {
      nodes: [],
      edges: [],
      commitMap: new Map(),
      childrenMap: new Map(),
      width: 600,
      height: 240
    };
  }

  const commitMap = new Map();
  const childrenMap = new Map();
  for (const c of commits) {
    commitMap.set(c.hash, c);
    childrenMap.set(c.hash, []);
  }

  for (const c of commits) {
    for (const p of c.parents || []) {
      if (childrenMap.has(p)) {
        childrenMap.get(p).push(c.hash);
      }
    }
  }

  // Chronological oldest -> newest sort with stable hash tiebreak
  const ordered = [...commits].sort((a, b) => {
    const ta = Date.parse(a.timestamp || 0) || 0;
    const tb = Date.parse(b.timestamp || 0) || 0;
    if (ta !== tb) return ta - tb;
    return a.hash.localeCompare(b.hash);
  });

  // Topological rank (X column): guarantees every parent sits left of every child
  const colByHash = new Map();
  let changed = true;
  for (const c of ordered) colByHash.set(c.hash, 0);

  let guard = ordered.length + 2;
  while (changed && guard-- > 0) {
    changed = false;
    for (const c of ordered) {
      let minCol = colByHash.get(c.hash);
      for (const p of c.parents || []) {
        if (colByHash.has(p)) {
          minCol = Math.max(minCol, colByHash.get(p) + 1);
        }
      }
      if (minCol !== colByHash.get(c.hash)) {
        colByHash.set(c.hash, minCol);
        changed = true;
      }
    }
  }

  ordered.sort((a, b) => colByHash.get(a.hash) - colByHash.get(b.hash));
  // Assign Y lanes per column so nodes never collide on the same (col, lane)
  const laneByHash = new Map();
  const occupiedInCol = new Map(); // col -> Set<lane>
  const reserveLane = (col, preferred = 0) => {
    if (!occupiedInCol.has(col)) occupiedInCol.set(col, new Set());
    const used = occupiedInCol.get(col);
    let lane = preferred;
    while (used.has(lane)) lane += 1;
    used.add(lane);
    return lane;
  };

  for (const c of ordered) {
    const col = colByHash.get(c.hash);
    const firstParent = (c.parents || []).find((p) => laneByHash.has(p));
    const preferredLane = firstParent ? laneByHash.get(firstParent) : 0;
    laneByHash.set(c.hash, reserveLane(col, preferredLane));
  }

  const COL_GAP = 156;
  const ROW_GAP = 76;
  const PAD_X = 90;
  const PAD_Y = 58;

  let maxCol = 0;
  let maxLane = 0;

  const nodes = ordered.map((c) => {
    const col = colByHash.get(c.hash);
    const lane = laneByHash.get(c.hash);
    maxCol = Math.max(maxCol, col);
    maxLane = Math.max(maxLane, lane);

    return {
      ...c,
      col,
      lane,
      x: PAD_X + col * COL_GAP,
      y: PAD_Y + lane * ROW_GAP,
      color: LANE_COLORS[lane % LANE_COLORS.length]
    };
  });

  const nodePosMap = new Map(nodes.map((n) => [n.hash, n]));
  const edges = [];

  for (const child of nodes) {
    for (let idx = 0; idx < (child.parents || []).length; idx += 1) {
      const parentHash = child.parents[idx];
      const parent = nodePosMap.get(parentHash);
      if (!parent) continue;
      edges.push({
        id: `${parent.hash}->${child.hash}`,
        from: parent.hash,
        to: child.hash,
        x1: parent.x + 52,
        y1: parent.y,
        x2: child.x - 52,
        y2: child.y,
        color: idx === 0 ? child.color : parent.color,
        isMergeEdge: idx > 0
      });
    }
  }

  return {
    nodes,
    edges,
    commitMap,
    childrenMap,
    width: Math.max(640, PAD_X * 2 + maxCol * COL_GAP + 80),
    height: Math.max(220, PAD_Y * 2 + maxLane * ROW_GAP + 40)
  };
}

/**
 * Compute full ancestor and descendant sets from `selectedHash` in a commit DAG.
 *
 * @param {string|null} selectedHash
 * @param {Map<string, object>} commitMap
 * @param {Map<string, string[]>} childrenMap
 * @returns {{ ancestors: Set<string>, descendants: Set<string> }}
 */
export function computeLineage(selectedHash, commitMap, childrenMap) {
  const ancestors = new Set();
  const descendants = new Set();
  if (!selectedHash || !commitMap.has(selectedHash)) {
    return { ancestors, descendants };
  }

  const upQueue = [...(commitMap.get(selectedHash).parents || [])];
  while (upQueue.length > 0) {
    const h = upQueue.shift();
    if (ancestors.has(h) || !commitMap.has(h)) continue;
    ancestors.add(h);
    for (const p of commitMap.get(h).parents || []) upQueue.push(p);
  }

  const downQueue = [...(childrenMap.get(selectedHash) || [])];
  while (downQueue.length > 0) {
    const h = downQueue.shift();
    if (descendants.has(h) || !commitMap.has(h)) continue;
    descendants.add(h);
    for (const ch of childrenMap.get(h) || []) downQueue.push(ch);
  }

  return { ancestors, descendants };
}

/**
 * Filter commits by branch ref tag, author substring, search query, and date range.
 */
export function filterCommits(commits, { branch = 'all', author = '', query = '', dateFrom = '', dateTo = '' } = {}) {
  const q = query.trim().toLowerCase();
  const a = author.trim().toLowerCase();
  const fromMs = dateFrom ? Date.parse(dateFrom) : null;
  const toMs = dateTo ? Date.parse(dateTo) + 86_400_000 - 1 : null;

  return commits.filter((c) => {
    if (branch && branch !== 'all' && !(c.refs || []).includes(branch)) {
      return false;
    }
    if (a && !(c.author || '').toLowerCase().includes(a)) {
      return false;
    }
    if (q) {
      const hay = `${c.hash} ${c.shortHash} ${c.message} ${c.author}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (fromMs || toMs) {
      const t = Date.parse(c.timestamp || '');
      if (fromMs && t < fromMs) return false;
      if (toMs && t > toMs) return false;
    }
    return true;
  });
}
