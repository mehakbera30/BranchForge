import { detectBinaryBuffer } from '@branchforge/diff-engine';
import { mergeTextThreeWay } from './threeWayText.js';

/**
 * Merge three flattened snapshot maps (`base`, `current`, `incoming`).
 * Never silently discards edits: preserves overlapping, modify-delete,
 * add-add, and binary conflicts for manual resolution.
 *
 * @param {object} objectStore ObjectStore instance (`readBlob`, `writeBlob`)
 * @param {Map<string, { path: string, mode: string, hash: string }>} baseFiles
 * @param {Map<string, { path: string, mode: string, hash: string }>} currentFiles
 * @param {Map<string, { path: string, mode: string, hash: string }>} incomingFiles
 * @param {object} [labels]
 * @param {string} [labels.currentLabel='HEAD']
 * @param {string} [labels.incomingLabel='incoming']
 * @returns {Promise<{
 *   clean: boolean,
 *   entries: Array<{ path: string, mode: string, hash: string, contentBuffer?: Buffer }>,
 *   deletedPaths: string[],
 *   conflicts: Array<{
 *     path: string,
 *     type: 'content'|'modify-delete'|'add-add'|'binary'|'mode',
 *     message: string,
 *     textConflicts?: Array<object>,
 *     currentContent?: Buffer|null,
 *     incomingContent?: Buffer|null,
 *     mergedBuffer?: Buffer|null
 *   }>
 * }>}
 */
export async function mergeTreesThreeWay(
  objectStore,
  baseFiles,
  currentFiles,
  incomingFiles,
  { currentLabel = 'HEAD', incomingLabel = 'incoming' } = {}
) {
  const allPaths = new Set([
    ...baseFiles.keys(),
    ...currentFiles.keys(),
    ...incomingFiles.keys()
  ]);
  const sortedPaths = [...allPaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const entries = [];
  const deletedPaths = [];
  const conflicts = [];

  for (const filePath of sortedPaths) {
    const base = baseFiles.get(filePath) || null;
    const cur = currentFiles.get(filePath) || null;
    const inc = incomingFiles.get(filePath) || null;

    // Case 1: Identical state on both current and incoming (including both deleted)
    if ((cur?.hash ?? null) === (inc?.hash ?? null) && (cur?.mode ?? null) === (inc?.mode ?? null)) {
      if (cur) entries.push(cur);
      else if (base) deletedPaths.push(filePath);
      continue;
    }

    // Case 2: Current unchanged from base -> take incoming
    if ((cur?.hash ?? null) === (base?.hash ?? null) && (cur?.mode ?? null) === (base?.mode ?? null)) {
      if (inc) entries.push(inc);
      else deletedPaths.push(filePath);
      continue;
    }

    // Case 3: Incoming unchanged from base -> keep current
    if ((inc?.hash ?? null) === (base?.hash ?? null) && (inc?.mode ?? null) === (base?.mode ?? null)) {
      if (cur) entries.push(cur);
      else deletedPaths.push(filePath);
      continue;
    }

    // Case 4: Modify-delete conflict (one side deleted, other modified)
    if (!cur || !inc) {
      const survivor = cur || inc;
      const survivorBuf = await objectStore.readBlob(survivor.hash);
      const deletedSide = !cur ? currentLabel : incomingLabel;
      const modifiedSide = cur ? currentLabel : incomingLabel;

      conflicts.push({
        path: filePath,
        type: 'modify-delete',
        message: `Modify/delete conflict on ${filePath}: modified in ${modifiedSide}, deleted in ${deletedSide}`,
        currentContent: cur ? survivorBuf : null,
        incomingContent: inc ? survivorBuf : null,
        mergedBuffer: survivorBuf
      });
      // Keep surviving bytes on disk so nothing is silently discarded
      entries.push(survivor);
      continue;
    }

    // Case 5: Both sides have the file (add-add or both modified)
    const curBuf = await objectStore.readBlob(cur.hash);
    const incBuf = await objectStore.readBlob(inc.hash);
    const baseBuf = base ? await objectStore.readBlob(base.hash) : Buffer.alloc(0);

    if (detectBinaryBuffer(curBuf) || detectBinaryBuffer(incBuf) || detectBinaryBuffer(baseBuf)) {
      conflicts.push({
        path: filePath,
        type: 'binary',
        message: `Binary conflict on ${filePath}: modified differently in ${currentLabel} and ${incomingLabel}`,
        currentContent: curBuf,
        incomingContent: incBuf,
        mergedBuffer: curBuf
      });
      entries.push(cur);
      continue;
    }

    const mode = cur.mode !== (base?.mode ?? null) ? cur.mode : inc.mode;
    const textMerge = mergeTextThreeWay(
      baseBuf.toString('utf8'),
      curBuf.toString('utf8'),
      incBuf.toString('utf8'),
      { currentLabel, incomingLabel }
    );

    const mergedBuffer = Buffer.from(textMerge.mergedText, 'utf8');

    if (textMerge.clean) {
      const stored = await objectStore.writeBlob(mergedBuffer);
      entries.push({
        path: filePath,
        mode,
        hash: stored.hash,
        contentBuffer: mergedBuffer
      });
    } else {
      const conflictType = !base ? 'add-add' : 'content';
      conflicts.push({
        path: filePath,
        type: conflictType,
        message: `${conflictType === 'add-add' ? 'Add/add' : 'Content'} conflict on ${filePath} (${textMerge.conflicts.length} conflict region(s))`,
        textConflicts: textMerge.conflicts,
        currentContent: curBuf,
        incomingContent: incBuf,
        mergedBuffer
      });
      entries.push({
        path: filePath,
        mode,
        hash: cur.hash
      });
    }
  }

  return {
    clean: conflicts.length === 0,
    entries,
    deletedPaths,
    conflicts
  };
}
