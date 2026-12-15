import { computeLcsDiff } from './lcs.js';
import { computeMyersDiff } from './myers.js';
import { buildDiffHunks, buildSplitRows, formatUnifiedDiff } from './hunks.js';

export const DEFAULT_MAX_DIFF_BYTES = 1_048_576; // 1 MiB safety limit
export const MAX_LCS_CELLS = 250_000; // Prevent quadratic memory blowup on LCS

/**
 * Detect binary content by scanning the first 8000 bytes for NUL (0x00).
 *
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function detectBinaryBuffer(buffer) {
  if (!buffer || buffer.length === 0) return false;
  const limit = Math.min(buffer.length, 8000);
  for (let i = 0; i < limit; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

/**
 * Split UTF-8 text into lines cleanly (normalizing CRLF for cross-platform diffs
 * and omitting trailing empty element produced by a final newline).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function splitLines(text) {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Compute a structured diff between two file Buffers (old vs new), handling
 * binary detection, large-file fallback limits, LCS vs Myers selection, and
 * unified + split hunk generation.
 *
 * @param {Buffer|null} oldBuffer
 * @param {Buffer|null} newBuffer
 * @param {object} [options]
 * @param {string} [options.filePath='file']
 * @param {'added'|'modified'|'deleted'} [options.status='modified']
 * @param {'myers'|'lcs'} [options.algorithm='myers']
 * @param {number} [options.contextLines=3]
 * @param {number} [options.maxDiffBytes=DEFAULT_MAX_DIFF_BYTES]
 */
export function diffBuffers(oldBuffer, newBuffer, options = {}) {
  const {
    filePath = 'file',
    status = 'modified',
    algorithm = 'myers',
    contextLines = 3,
    maxDiffBytes = DEFAULT_MAX_DIFF_BYTES
  } = options;

  const oldBuf = oldBuffer ?? Buffer.alloc(0);
  const newBuf = newBuffer ?? Buffer.alloc(0);

  if (oldBuf.equals(newBuf)) {
    return {
      filePath,
      status,
      changed: false,
      binary: false,
      tooLarge: false,
      algorithm,
      additions: 0,
      deletions: 0,
      hunks: [],
      splitHunks: [],
      unifiedText: ''
    };
  }

  if (detectBinaryBuffer(oldBuf) || detectBinaryBuffer(newBuf)) {
    return {
      filePath,
      status,
      changed: true,
      binary: true,
      tooLarge: false,
      algorithm: 'binary-skip',
      additions: 0,
      deletions: 0,
      hunks: [],
      splitHunks: [],
      unifiedText: formatUnifiedDiff({ filePath, status, binary: true })
    };
  }

  if (oldBuf.length > maxDiffBytes || newBuf.length > maxDiffBytes) {
    return {
      filePath,
      status,
      changed: true,
      binary: false,
      tooLarge: true,
      algorithm: 'size-limit-fallback',
      additions: 0,
      deletions: 0,
      hunks: [],
      splitHunks: [],
      unifiedText: formatUnifiedDiff({
        filePath,
        status,
        tooLarge: true,
        maxBytes: maxDiffBytes
      })
    };
  }

  const linesA = splitLines(oldBuf.toString('utf8'));
  const linesB = splitLines(newBuf.toString('utf8'));

  let chosenAlg = algorithm;
  if (chosenAlg === 'lcs' && linesA.length * linesB.length > MAX_LCS_CELLS) {
    chosenAlg = 'myers';
  }

  const ops = chosenAlg === 'lcs' ? computeLcsDiff(linesA, linesB) : computeMyersDiff(linesA, linesB);

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === 'insert') additions += 1;
    else if (op.type === 'delete') deletions += 1;
  }

  const hunks = buildDiffHunks(ops, contextLines);
  const splitHunks = buildSplitRows(hunks);
  const unifiedText = formatUnifiedDiff({ filePath, status, hunks });

  return {
    filePath,
    status,
    changed: true,
    binary: false,
    tooLarge: false,
    algorithm: chosenAlg,
    additions,
    deletions,
    hunks,
    splitHunks,
    unifiedText
  };
}
