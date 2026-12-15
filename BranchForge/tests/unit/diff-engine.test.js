import { describe, expect, it } from 'vitest';
import {
  buildDiffHunks,
  buildSplitRows,
  computeLcsDiff,
  computeMyersDiff,
  diffBuffers
} from '@branchforge/diff-engine';

function reconstructFromOps(ops) {
  const oldLines = [];
  const newLines = [];
  for (const op of ops) {
    if (op.type === 'equal') {
      oldLines.push(op.line);
      newLines.push(op.line);
    } else if (op.type === 'delete') {
      oldLines.push(op.line);
    } else if (op.type === 'insert') {
      newLines.push(op.line);
    }
  }
  return { oldLines, newLines };
}

describe('Phase 5 diff-engine: LCS, Myers, hunks, split rows, binary & large limits', () => {
  it('computes exact lossless diffs with both LCS and Myers algorithms', () => {
    const a = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
    const b = ['alpha', 'BETA', 'gamma', 'inserted', 'epsilon'];

    const lcsOps = computeLcsDiff(a, b);
    const myersOps = computeMyersDiff(a, b);

    expect(reconstructFromOps(lcsOps)).toEqual({ oldLines: a, newLines: b });
    expect(reconstructFromOps(myersOps)).toEqual({ oldLines: a, newLines: b });

    const myersDels = myersOps.filter((o) => o.type === 'delete').map((o) => o.line);
    const myersIns = myersOps.filter((o) => o.type === 'insert').map((o) => o.line);
    expect(myersDels).toEqual(['beta', 'delta']);
    expect(myersIns).toEqual(['BETA', 'inserted']);
  });

  it('handles identical and empty inputs in Myers diff', () => {
    expect(computeMyersDiff(['a', 'b'], ['a', 'b']).every((o) => o.type === 'equal')).toBe(true);
    expect(computeMyersDiff([], ['x', 'y']).map((o) => o.type)).toEqual(['insert', 'insert']);
    expect(computeMyersDiff(['x'], []).map((o) => o.type)).toEqual(['delete']);
    expect(computeMyersDiff([], [])).toEqual([]);
  });

  it('groups distant changes into separate hunks and pairs split rows', () => {
    const a = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`);
    const b = [...a];
    b[1] = 'line-2-edited';
    b[18] = 'line-19-edited';

    const ops = computeMyersDiff(a, b);
    const hunks = buildDiffHunks(ops, 2);
    expect(hunks).toHaveLength(2);

    const split = buildSplitRows(hunks);
    expect(split).toHaveLength(2);
    const changeRow = split[0].rows.find((r) => r.type === 'change');
    expect(changeRow).toMatchObject({
      leftLineNumber: 2,
      leftText: 'line-2',
      rightLineNumber: 2,
      rightText: 'line-2-edited'
    });
  });

  it('detects binary files and enforces large-file limits', () => {
    const binA = Buffer.from([0x00, 0x01, 0x02]);
    const binB = Buffer.from([0x00, 0x01, 0x03]);
    const binDiff = diffBuffers(binA, binB, { filePath: 'logo.png' });
    expect(binDiff.binary).toBe(true);
    expect(binDiff.unifiedText).toContain('Binary files differ');

    const bigA = Buffer.from('a\n'.repeat(100), 'utf8');
    const bigB = Buffer.from('b\n'.repeat(100), 'utf8');
    const bigDiff = diffBuffers(bigA, bigB, { filePath: 'huge.txt', maxDiffBytes: 50 });
    expect(bigDiff.tooLarge).toBe(true);
    expect(bigDiff.unifiedText).toContain('exceeds 50 byte limit');
  });
});
