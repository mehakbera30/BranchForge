/**
 * Compute an exact line-by-line diff using Dynamic Programming Longest Common
 * Subsequence (LCS). Ideal for small examples and pedagogical comparison.
 * Time: O(N * M), Space: O(N * M).
 *
 * @param {string[]} linesA
 * @param {string[]} linesB
 * @returns {Array<{ type: 'equal'|'insert'|'delete', line: string, oldLineNumber: number|null, newLineNumber: number|null }>}
 */
export function computeLcsDiff(linesA, linesB) {
  const n = linesA.length;
  const m = linesB.length;

  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (linesA[i] === linesB[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (linesA[i] === linesB[j]) {
      ops.push({
        type: 'equal',
        line: linesA[i],
        oldLineNumber: i + 1,
        newLineNumber: j + 1
      });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({
        type: 'delete',
        line: linesA[i],
        oldLineNumber: i + 1,
        newLineNumber: null
      });
      i += 1;
    } else {
      ops.push({
        type: 'insert',
        line: linesB[j],
        oldLineNumber: null,
        newLineNumber: j + 1
      });
      j += 1;
    }
  }

  while (i < n) {
    ops.push({ type: 'delete', line: linesA[i], oldLineNumber: i + 1, newLineNumber: null });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: 'insert', line: linesB[j], oldLineNumber: null, newLineNumber: j + 1 });
    j += 1;
  }

  return ops;
}
