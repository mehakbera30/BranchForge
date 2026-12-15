import crypto from 'node:crypto';
import {
  CorruptObjectError,
  BranchForgeError,
  HASH_ALGORITHM,
  HASH_HEX_LENGTH,
  VALID_OBJECT_TYPES
} from '@branchforge/shared';

const HASH_REGEX = new RegExp(`^[a-f0-9]{${HASH_HEX_LENGTH}}$`);

/**
 * Validate a full 64-character lowercase SHA-256 hex digest.
 *
 * @param {string} hash
 * @returns {string}
 */
export function assertValidHash(hash) {
  if (typeof hash !== 'string' || !HASH_REGEX.test(hash)) {
    throw new BranchForgeError(`Invalid SHA-256 object hash: "${hash}"`, {
      code: 'INVALID_HASH',
      hint: 'Object hashes must be 64 lowercase hexadecimal SHA-256 characters.'
    });
  }
  return hash;
}

/**
 * Compute the SHA-256 hex digest of an arbitrary Buffer.
 *
 * @param {Buffer} buffer
 * @returns {string}
 */
export function sha256Hex(buffer) {
  return crypto.createHash(HASH_ALGORITHM).update(buffer).digest('hex');
}

/**
 * Deterministically serialize an object as:
 *   `<type> <byteLength>\0<contentBytes>`
 * and compute its SHA-256 hash over the full serialized payload.
 *
 * @param {'blob'|'tree'|'commit'|'tag'} type
 * @param {Buffer|string} content
 * @returns {{ hash: string, rawBuffer: Buffer, contentBuffer: Buffer, byteLength: number }}
 */
export function serializeObject(type, content) {
  if (!VALID_OBJECT_TYPES.has(type)) {
    throw new BranchForgeError(`Unsupported object type: "${type}"`, {
      code: 'INVALID_OBJECT_TYPE',
      hint: `Expected one of: ${[...VALID_OBJECT_TYPES].join(', ')}`
    });
  }

  const contentBuffer = Buffer.isBuffer(content)
    ? content
    : Buffer.from(String(content), 'utf8');

  const header = Buffer.from(`${type} ${contentBuffer.length}\0`, 'utf8');
  const rawBuffer = Buffer.concat([header, contentBuffer]);
  const hash = sha256Hex(rawBuffer);

  return {
    hash,
    rawBuffer,
    contentBuffer,
    byteLength: contentBuffer.length
  };
}

/**
 * Parse and verify an uncompressed raw object buffer.
 * Checks header syntax, supported object type, exact byte length, and
 * (when provided) exact SHA-256 digest match.
 *
 * @param {Buffer} rawBuffer
 * @param {string|null} [expectedHash=null]
 * @returns {{ type: string, byteLength: number, contentBuffer: Buffer, hash: string }}
 */
export function deserializeObject(rawBuffer, expectedHash = null) {
  const refHash = expectedHash ?? 'unknown';

  if (!Buffer.isBuffer(rawBuffer)) {
    throw new CorruptObjectError(refHash, 'expected Buffer');
  }

  const nullIndex = rawBuffer.indexOf(0);
  if (nullIndex === -1) {
    throw new CorruptObjectError(refHash, 'missing null header terminator');
  }

  const headerStr = rawBuffer.subarray(0, nullIndex).toString('utf8');
  const spaceIndex = headerStr.indexOf(' ');
  if (spaceIndex === -1) {
    throw new CorruptObjectError(refHash, `malformed header "${headerStr}"`);
  }

  const type = headerStr.slice(0, spaceIndex);
  const lengthStr = headerStr.slice(spaceIndex + 1);
  if (!VALID_OBJECT_TYPES.has(type)) {
    throw new CorruptObjectError(refHash, `unknown object type "${type}"`);
  }

  if (!/^\d+$/.test(lengthStr)) {
    throw new CorruptObjectError(refHash, `invalid byte length "${lengthStr}"`);
  }

  const declaredLength = Number(lengthStr);
  const contentBuffer = rawBuffer.subarray(nullIndex + 1);

  if (contentBuffer.length !== declaredLength) {
    throw new CorruptObjectError(
      refHash,
      `declared length ${declaredLength} does not match actual ${contentBuffer.length}`
    );
  }

  const actualHash = sha256Hex(rawBuffer);
  if (expectedHash && actualHash !== expectedHash) {
    throw new CorruptObjectError(
      expectedHash,
      `hash mismatch (computed ${actualHash})`
    );
  }

  return {
    type,
    byteLength: declaredLength,
    contentBuffer,
    hash: actualHash
  };
}
