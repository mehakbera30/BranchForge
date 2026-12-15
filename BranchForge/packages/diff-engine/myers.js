/**
 * Compute a shortest edit script between `linesA` and `linesB` using Myers'
 * O((N + M) * D) greedy diff algorithm, where D is the minimum edit distance.
 *
 * @param {string[]} linesA
 * @param {string[]} linesB
 * @returns {Array<{ type: 'equal'|'insert'|'delete', line: string, oldLineNumber: number|null, newLineNumber: number|null }>}
 */
export function computeMyersDiff(linesA, linesB) {
  const n = linesA.length;
  const m = linesB.length;

  if (n === 0 && m === 0) return [];
  if (n === 0) {
    return linesB.map((line, idx) => ({
      type: 'insert',
      line,
      oldLineNumber: null,
      newLineNumber: idx + 1
    }));
  }
  if (m === 0) {
    return linesA.map((line, idx) => ({
      type: 'delete',
      line,
      oldLineNumber: idx + 1,
      newLineNumber: null
    }));
  }

  const max = n + m;
  const v = new Int32Array(2 * max + 1);
  v[1 + max] = 0;

  const trace = [];
  let found = false;

  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(v.slice());

    for (let k = -d; k <= d; k += 2) {
      const goDown = k === -d || (k !== d && v[k - 1 + max] < v[k + 1 + max]);
      let x = goDown ? v[k + 1 + max] : v[k - 1 + max] + 1;
      let y = x - k;

      while (x < n && y < m && linesA[x] === linesB[y]) {
        x += 1;
        y += 1;
      }

      v[k + max] = x;

      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }

  // Backtrack shortest edit path
  const opsReversed = [];
  let x = n;
  let y = m;

  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const vPrev = trace[d];
    const k = x - y;
    const goDown = k === -d || (k !== d && vPrev[k - 1 + max] < vPrev[k + 1 + max]);
    const prevK = goDown ? k + 1 : k - 1;
    const prevX = vPrev[prevK + max];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      opsReversed.push({
        type: 'equal',
        line: linesA[x - 1],
        oldLineNumber: x,
        newLineNumber: y
      });
      x -= 1;
      y -= 1;
    }

    if (d > 0) {
      if (x === prevX) {
        opsReversed.push({
          type: 'insert',
          line: linesB[y - 1],
          oldLineNumber: null,
          newLineNumber: y
        });
        y -= 1;
      } else {
        opsReversed.push({
          type: 'delete',
          line: linesA[x - 1],
          oldLineNumber: x,
          newLineNumber: null
        });
        x -= 1;
      }
    }
  }

  opsReversed.reverse();
  return opsReversed;
}
