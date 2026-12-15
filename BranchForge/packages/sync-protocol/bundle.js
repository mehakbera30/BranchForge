import { BranchForgeError } from '@branchforge/shared';

export const DEFAULT_TRANSFER_BATCH_SIZE = 25;

/**
 * Split an array into deterministic fixed-size batches.
 *
 * @template T
 * @param {T[]} items
 * @param {number} [batchSize=DEFAULT_TRANSFER_BATCH_SIZE]
 * @returns {T[][]}
 */
export function chunkItems(items, batchSize = DEFAULT_TRANSFER_BATCH_SIZE) {
  const size = Math.max(1, batchSize);
  const batches = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

/**
 * Encode a verified object from an ObjectStore into a transport payload.
 *
 * @param {object} objectStore
 * @param {string} hash
 */
export async function encodeTransferObject(objectStore, hash) {
  const obj = await objectStore.readObject(hash);
  return {
    hash: obj.hash,
    type: obj.type,
    byteLength: obj.byteLength,
    contentBase64: obj.contentBuffer.toString('base64')
  };
}

/**
 * Decode and cryptographically verify a transferred object against its claimed hash
 * before storing it.
 *
 * @param {object} targetStore ObjectStore or ServerRepoStorage-like store with `hashObject`
 * @param {{ hash: string, type: string, contentBase64: string }} item
 * @returns {Buffer}
 */
export function decodeAndVerifyTransferObject(objectStore, item) {
  if (!item || typeof item.hash !== 'string' || typeof item.type !== 'string' || typeof item.contentBase64 !== 'string') {
    throw new BranchForgeError('Malformed transfer object payload.', {
      code: 'MALFORMED_TRANSFER_OBJECT'
    });
  }

  const contentBuffer = Buffer.from(item.contentBase64, 'base64');
  const computedHash = objectStore.hashObject(item.type, contentBuffer);
  if (computedHash !== item.hash) {
    throw new BranchForgeError(
      `Transfer integrity check failed for ${item.hash}: computed ${computedHash}.`,
      { code: 'CORRUPT_TRANSFER_OBJECT' }
    );
  }

  return contentBuffer;
}
