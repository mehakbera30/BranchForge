export { computeLcsDiff } from './lcs.js';
export { computeMyersDiff } from './myers.js';
export { buildDiffHunks, buildSplitRows, formatUnifiedDiff } from './hunks.js';
export {
  DEFAULT_MAX_DIFF_BYTES,
  MAX_LCS_CELLS,
  detectBinaryBuffer,
  splitLines,
  diffBuffers
} from './diffService.js';
