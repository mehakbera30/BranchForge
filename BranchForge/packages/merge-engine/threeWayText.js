import { computeMyersDiff, splitLines } from '@branchforge/diff-engine';

/**
 * Convert Myers diff ops against `baseLines` into contiguous base-anchored edit chunks.
 * Each chunk represents replacing `baseLines[baseStart .. baseEnd)` with `replacementLines`.
 *
 * @param {ReturnType<typeof computeMyersDiff>} ops
 */
function opsToBaseChunks(ops) {
  const chunks = [];
  let baseCursor = 0;
  let active = null;

  for (const op of ops) {
    if (op.type === 'equal') {
      if (active) {
        chunks.push(active);
        active = null;
      }
      baseCursor += 1;
    } else if (op.type === 'delete') {
      if (!active) {
        active = { baseStart: baseCursor, baseEnd: baseCursor, replacementLines: [] };
      }
      active.baseEnd += 1;
      baseCursor += 1;
    } else if (op.type === 'insert') {
      if (!active) {
        active = { baseStart: baseCursor, baseEnd: baseCursor, replacementLines: [] };
      }
      active.replacementLines.push(op.line);
    }
  }

  if (active) chunks.push(active);
  return chunks;
}

function chunksOverlap(a, b) {
  const aInsert = a.baseStart === a.baseEnd;
  const bInsert = b.baseStart === b.baseEnd;
  if (aInsert && bInsert) return a.baseStart === b.baseStart;
  if (aInsert) return a.baseStart >= b.baseStart && a.baseStart < b.baseEnd;
  if (bInsert) return b.baseStart >= a.baseStart && b.baseStart < a.baseEnd;
  return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
}

function applyChunksToSlice(baseLines, start, end, chunks) {
  const out = [];
  let cursor = start;
  for (const chunk of chunks) {
    while (cursor < chunk.baseStart) {
      out.push(baseLines[cursor]);
      cursor += 1;
    }
    out.push(...chunk.replacementLines);
    cursor = chunk.baseEnd;
  }
  while (cursor < end) {
    out.push(baseLines[cursor]);
    cursor += 1;
  }
  return out;
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Perform a three-way line-based merge over `(baseText, currentText, incomingText)`.
 * Combines independent non-overlapping edits cleanly, deduplicates identical
 * edits on both sides, and preserves overlapping edits with conflict markers.
 *
 * @param {string} baseText
 * @param {string} currentText
 * @param {string} incomingText
 * @param {object} [options]
 * @param {string} [options.currentLabel='HEAD']
 * @param {string} [options.incomingLabel='incoming']
 * @returns {{
 *   clean: boolean,
 *   mergedText: string,
 *   conflicts: Array<{
 *     id: number,
 *     startLine: number,
 *     endLine: number,
 *     baseLines: string[],
 *     currentLines: string[],
 *     incomingLines: string[]
 *   }>
 * }}
 */
export function mergeTextThreeWay(
  baseText,
  currentText,
  incomingText,
  { currentLabel = 'HEAD', incomingLabel = 'incoming' } = {}
) {
  const baseLines = splitLines(baseText);
  const currentLines = splitLines(currentText);
  const incomingLines = splitLines(incomingText);

  const curChunks = opsToBaseChunks(computeMyersDiff(baseLines, currentLines));
  const incChunks = opsToBaseChunks(computeMyersDiff(baseLines, incomingLines));

  const outputLines = [];
  const conflicts = [];

  let basePos = 0;
  let ci = 0;
  let ii = 0;

  while (ci < curChunks.length || ii < incChunks.length) {
    const nextCur = curChunks[ci] ?? null;
    const nextInc = incChunks[ii] ?? null;

    const curStart = nextCur ? nextCur.baseStart : Infinity;
    const incStart = nextInc ? nextInc.baseStart : Infinity;
    const nextStart = Math.min(curStart, incStart);

    // Emit unchanged base lines before next edit
    while (basePos < nextStart) {
      outputLines.push(baseLines[basePos]);
      basePos += 1;
    }

    // Check if the earliest chunk(s) overlap with the other branch
    const takeCurrentFirst = curStart <= incStart;
    const seed = takeCurrentFirst ? nextCur : nextInc;

    const curCluster = [];
    const incCluster = [];
    let clusterEnd = seed.baseEnd;

    if (takeCurrentFirst) {
      curCluster.push(seed);
      ci += 1;
    } else {
      incCluster.push(seed);
      ii += 1;
    }

    // Expand cluster while chunks from either side overlap [nextStart, clusterEnd]
    let expanded = true;
    while (expanded) {
      expanded = false;
      const clusterSpan = { baseStart: nextStart, baseEnd: clusterEnd };

      while (
        ci < curChunks.length &&
        (chunksOverlap(curChunks[ci], clusterSpan) ||
          incCluster.some((ic) => chunksOverlap(curChunks[ci], ic)))
      ) {
        const c = curChunks[ci];
        curCluster.push(c);
        if (c.baseEnd > clusterEnd) clusterEnd = c.baseEnd;
        ci += 1;
        expanded = true;
      }

      while (
        ii < incChunks.length &&
        (chunksOverlap(incChunks[ii], { baseStart: nextStart, baseEnd: clusterEnd }) ||
          curCluster.some((cc) => chunksOverlap(incChunks[ii], cc)))
      ) {
        const inc = incChunks[ii];
        incCluster.push(inc);
        if (inc.baseEnd > clusterEnd) clusterEnd = inc.baseEnd;
        ii += 1;
        expanded = true;
      }
    }

    if (curCluster.length > 0 && incCluster.length === 0) {
      outputLines.push(...applyChunksToSlice(baseLines, nextStart, clusterEnd, curCluster));
      basePos = clusterEnd;
      continue;
    }

    if (incCluster.length > 0 && curCluster.length === 0) {
      outputLines.push(...applyChunksToSlice(baseLines, nextStart, clusterEnd, incCluster));
      basePos = clusterEnd;
      continue;
    }

    // Both sides touched overlapping base span
    const resolvedCur = applyChunksToSlice(baseLines, nextStart, clusterEnd, curCluster);
    const resolvedInc = applyChunksToSlice(baseLines, nextStart, clusterEnd, incCluster);

    if (arraysEqual(resolvedCur, resolvedInc)) {
      outputLines.push(...resolvedCur);
    } else {
      const startLine = outputLines.length + 1;
      outputLines.push(`<<<<<<< ${currentLabel}`);
      outputLines.push(...resolvedCur);
      outputLines.push('=======');
      outputLines.push(...resolvedInc);
      outputLines.push(`>>>>>>> ${incomingLabel}`);
      const endLine = outputLines.length;

      conflicts.push({
        id: conflicts.length + 1,
        startLine,
        endLine,
        baseLines: baseLines.slice(nextStart, clusterEnd),
        currentLines: resolvedCur,
        incomingLines: resolvedInc
      });
    }

    basePos = clusterEnd;
  }

  while (basePos < baseLines.length) {
    outputLines.push(baseLines[basePos]);
    basePos += 1;
  }

  const hasTrailingNewline =
    currentText.endsWith('\n') || incomingText.endsWith('\n') || baseText.endsWith('\n');
  const mergedText =
    outputLines.length === 0 ? '' : `${outputLines.join('\n')}${hasTrailingNewline ? '\n' : ''}`;

  return {
    clean: conflicts.length === 0,
    mergedText,
    conflicts
  };
}

/**
 * Detect whether text still contains unresolved BranchForge conflict markers.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasConflictMarkers(text) {
  return /^(<{7} |={7}$|>{7} )/m.test(text);
}
