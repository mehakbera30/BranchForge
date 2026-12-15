/**
 * Group raw line diff operations into contextual unified hunks.
 *
 * @param {Array<{ type: 'equal'|'insert'|'delete', line: string, oldLineNumber: number|null, newLineNumber: number|null }>} ops
 * @param {number} [contextLines=3]
 */
export function buildDiffHunks(ops, contextLines = 3) {
  const changeIndices = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].type !== 'equal') {
      changeIndices.push(i);
    }
  }

  if (changeIndices.length === 0) return [];

  const ranges = [];
  let start = Math.max(0, changeIndices[0] - contextLines);
  let end = Math.min(ops.length - 1, changeIndices[0] + contextLines);

  for (let idx = 1; idx < changeIndices.length; idx += 1) {
    const c = changeIndices[idx];
    const nextStart = Math.max(0, c - contextLines);
    const nextEnd = Math.min(ops.length - 1, c + contextLines);

    if (nextStart <= end + 1) {
      end = nextEnd;
    } else {
      ranges.push([start, end]);
      start = nextStart;
      end = nextEnd;
    }
  }
  ranges.push([start, end]);

  return ranges.map(([rangeStart, rangeEnd]) => {
    const slice = ops.slice(rangeStart, rangeEnd + 1);
    let oldCount = 0;
    let newCount = 0;
    let oldStart = null;
    let newStart = null;

    for (const op of slice) {
      if (op.type === 'equal' || op.type === 'delete') {
        if (oldStart === null) oldStart = op.oldLineNumber;
        oldCount += 1;
      }
      if (op.type === 'equal' || op.type === 'insert') {
        if (newStart === null) newStart = op.newLineNumber;
        newCount += 1;
      }
    }

    // Determine anchor line numbers when one side is completely empty in this hunk
    if (oldStart === null) {
      const priorOld = ops
        .slice(0, rangeStart)
        .reverse()
        .find((o) => o.oldLineNumber !== null);
      oldStart = priorOld ? priorOld.oldLineNumber : 0;
    }
    if (newStart === null) {
      const priorNew = ops
        .slice(0, rangeStart)
        .reverse()
        .find((o) => o.newLineNumber !== null);
      newStart = priorNew ? priorNew.newLineNumber : 0;
    }

    return {
      oldStart,
      oldCount,
      newStart,
      newCount,
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      lines: slice
    };
  });
}

/**
 * Pair deletions and insertions within each hunk into side-by-side split rows.
 *
 * @param {ReturnType<typeof buildDiffHunks>} hunks
 */
export function buildSplitRows(hunks) {
  return hunks.map((hunk) => {
    const rows = [];
    const lines = hunk.lines;
    let i = 0;

    while (i < lines.length) {
      if (lines[i].type === 'equal') {
        rows.push({
          type: 'equal',
          leftLineNumber: lines[i].oldLineNumber,
          leftText: lines[i].line,
          rightLineNumber: lines[i].newLineNumber,
          rightText: lines[i].line
        });
        i += 1;
        continue;
      }

      const dels = [];
      const ins = [];
      while (i < lines.length && lines[i].type === 'delete') {
        dels.push(lines[i]);
        i += 1;
      }
      while (i < lines.length && lines[i].type === 'insert') {
        ins.push(lines[i]);
        i += 1;
      }

      const pairCount = Math.max(dels.length, ins.length);
      for (let p = 0; p < pairCount; p += 1) {
        const d = dels[p] || null;
        const n = ins[p] || null;
        rows.push({
          type: d && n ? 'change' : d ? 'delete' : 'insert',
          leftLineNumber: d ? d.oldLineNumber : null,
          leftText: d ? d.line : null,
          rightLineNumber: n ? n.newLineNumber : null,
          rightText: n ? n.line : null
        });
      }
    }

    return {
      header: hunk.header,
      rows
    };
  });
}

/**
 * Format a file diff result into unified diff text.
 */
export function formatUnifiedDiff({
  filePath,
  status = 'modified',
  binary = false,
  tooLarge = false,
  maxBytes = 0,
  hunks = []
}) {
  const oldLabel = status === 'added' ? '/dev/null' : `a/${filePath}`;
  const newLabel = status === 'deleted' ? '/dev/null' : `b/${filePath}`;
  const header = [`diff --forge a/${filePath} b/${filePath}`, `--- ${oldLabel}`, `+++ ${newLabel}`];

  if (binary) {
    return `${header.join('\n')}\nBinary files differ\n`;
  }
  if (tooLarge) {
    return `${header.join('\n')}\nDiff skipped: file exceeds ${maxBytes} byte limit\n`;
  }

  const body = [];
  for (const hunk of hunks) {
    body.push(hunk.header);
    for (const op of hunk.lines) {
      const prefix = op.type === 'insert' ? '+' : op.type === 'delete' ? '-' : ' ';
      body.push(`${prefix}${op.line}`);
    }
  }

  return body.length > 0 ? `${header.join('\n')}\n${body.join('\n')}\n` : '';
}
