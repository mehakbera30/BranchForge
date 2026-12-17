import { BranchForgeError } from '@branchforge/shared';

export const DEFAULT_TRANSFER_BATCH_SIZE = 25;
export const DEFAULT_MAX_OBJECT_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_BATCH_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const DEFAULT_CHUNK_THRESHOLD_BYTES = 1024 * 1024;
export const DEFAULT_STREAM_CHUNK_BYTES = 512 * 1024;

/**
 * Estimate the JSON transport byte size for an object of `rawByteLength`
 * after base64 expansion (~4/3x) plus JSON envelope metadata.
 *
 * @param {number} rawByteLength
 * @returns {number}
 */
export function estimateTransferPayloadBytes(rawByteLength) {
  const bytes = Math.max(0, Number(rawByteLength) || 0);
  const base64Bytes = Math.ceil(bytes / 3) * 4;
  return base64Bytes + 192;
}

/**
 * Format a byte count into a human-readable IEC string (e.g. "4.82 MiB").
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatTransferBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (value >= 1024) {
    return `${(value / 1024).toFixed(1)} KiB`;
  }
  return `${value} B`;
}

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
 * Group transfer items into batches respecting both maximum item count and
 * maximum encoded JSON payload byte budget (accounting for base64 expansion).
 *
 * @template T
 * @param {T[]} items
 * @param {object} [options]
 * @param {number} [options.maxItems=DEFAULT_TRANSFER_BATCH_SIZE]
 * @param {number} [options.maxPayloadBytes=DEFAULT_MAX_BATCH_PAYLOAD_BYTES]
 * @param {(item: T) => number} [options.getByteLength]
 * @returns {T[][]}
 */
export function batchObjectsBySize(
  items,
  {
    maxItems = DEFAULT_TRANSFER_BATCH_SIZE,
    maxPayloadBytes = DEFAULT_MAX_BATCH_PAYLOAD_BYTES,
    getByteLength = (item) => item?.byteLength || 0
  } = {}
) {
  const itemCap = Math.max(1, maxItems);
  const byteCap = Math.max(1024, maxPayloadBytes);
  const batches = [];
  let currentBatch = [];
  let currentBytes = 64; // outer JSON wrapper overhead

  for (const item of items) {
    const estimatedBytes = estimateTransferPayloadBytes(getByteLength(item));
    const exceedsCount = currentBatch.length >= itemCap;
    const exceedsBytes = currentBatch.length > 0 && currentBytes + estimatedBytes > byteCap;

    if (exceedsCount || exceedsBytes) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 64;
    }

    currentBatch.push(item);
    currentBytes += estimatedBytes;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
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
