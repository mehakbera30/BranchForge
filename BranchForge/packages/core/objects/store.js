import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { BranchForgeError, CorruptObjectError, HASH_HEX_LENGTH, OBJECT_TYPES } from '@branchforge/shared';
import { writeFileAtomic } from '../filesystem/atomic.js';
import { assertValidHash, deserializeObject, serializeObject } from './hash.js';
import {
  isBinaryBuffer,
  parseCommit,
  parseTag,
  parseTreeEntries,
  serializeCommit,
  serializeTag,
  serializeTreeEntries
} from './serializers.js';

const deflate = promisify(zlib.deflate);
const inflate = promisify(zlib.inflate);

/**
 * Content-addressable object store backed by `.forge/objects/<hh>/<rest>`.
 * Objects are deterministically serialized, hashed with SHA-256 prior to
 * Zlib compression, and written atomically to prevent partial corruption.
 */
export class ObjectStore {
  /**
   * @param {string} objectsRoot Absolute path to `.forge/objects`
   */
  constructor(objectsRoot) {
    this.objectsRoot = objectsRoot;
    this._pendingWrites = new Map();
  }

  /**
   * Resolve the two-level fan-out storage path for a SHA-256 hash.
   *
   * @param {string} hash
   * @returns {string}
   */
  getObjectPath(hash) {
    const validHash = assertValidHash(hash);
    const fanOut = validHash.slice(0, 2);
    const remainder = validHash.slice(2);
    return path.join(this.objectsRoot, fanOut, remainder);
  }

  /**
   * Check whether an object exists on disk.
   *
   * @param {string} hash
   * @returns {Promise<boolean>}
   */
  async exists(hash) {
    try {
      await fs.access(this.getObjectPath(hash));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Hash an object in memory without writing it to disk.
   *
   * @param {'blob'|'tree'|'commit'|'tag'} type
   * @param {Buffer|string} content
   * @returns {string}
   */
  hashObject(type, content) {
    return serializeObject(type, content).hash;
  }

  /**
   * Serialize, hash, compress, and persist an immutable object.
   * Identical content reuses the existing stored object without rewriting.
   *
   * @param {'blob'|'tree'|'commit'|'tag'} type
   * @param {Buffer|string} content
   * @returns {Promise<{ hash: string, type: string, byteLength: number, compressedLength: number, reused: boolean }>}
   */
  async writeObject(type, content) {
    const { hash, rawBuffer, byteLength } = serializeObject(type, content);
    const objectPath = this.getObjectPath(hash);

    if (await this.exists(hash)) {
      const stat = await fs.stat(objectPath);
      return {
        hash,
        type,
        byteLength,
        compressedLength: stat.size,
        reused: true
      };
    }

    if (this._pendingWrites.has(hash)) {
      const firstResult = await this._pendingWrites.get(hash);
      return { ...firstResult, reused: true };
    }

    const writePromise = (async () => {
      const compressed = await deflate(rawBuffer);
      try {
        await writeFileAtomic(objectPath, compressed);
        return {
          hash,
          type,
          byteLength,
          compressedLength: compressed.length,
          reused: false
        };
      } catch (error) {
        // Another concurrent process may have atomically created the exact immutable CAS object
        if (
          (error.code === 'EEXIST' || error.code === 'EPERM' || error.code === 'EBUSY') &&
          (await this.exists(hash))
        ) {
          const verified = await this.readObject(hash);
          if (verified.hash === hash) {
            const stat = await fs.stat(objectPath);
            return {
              hash,
              type,
              byteLength,
              compressedLength: stat.size,
              reused: true
            };
          }
        }
        throw error;
      }
    })();

    this._pendingWrites.set(hash, writePromise);
    try {
      return await writePromise;
    } finally {
      this._pendingWrites.delete(hash);
    }
  }

  /**
   * Read, decompress, and cryptographically verify an object by hash.
   *
   * @param {string} hash
   * @returns {Promise<{ hash: string, type: string, byteLength: number, contentBuffer: Buffer }>}
   */
  async readObject(hash) {
    const validHash = assertValidHash(hash);
    const objectPath = this.getObjectPath(validHash);

    let compressed;
    try {
      compressed = await fs.readFile(objectPath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new BranchForgeError(`Object not found: ${validHash}`, {
          code: 'OBJECT_NOT_FOUND',
          hint: 'Run "forge verify" to inspect repository integrity.'
        });
      }
      throw error;
    }

    let rawBuffer;
    try {
      rawBuffer = await inflate(compressed);
    } catch (error) {
      throw new CorruptObjectError(validHash, `Zlib decompression failed: ${error.message}`);
    }

    return deserializeObject(rawBuffer, validHash);
  }

  /**
   * Resolve a full hash or unambiguous >=4-character hex prefix to a 64-char hash.
   *
   * @param {string} hashOrPrefix
   * @returns {Promise<string>}
   */
  async resolveHash(hashOrPrefix) {
    if (typeof hashOrPrefix !== 'string') {
      throw new BranchForgeError('Object reference must be a string.', {
        code: 'INVALID_HASH_PREFIX'
      });
    }

    const normalized = hashOrPrefix.trim().toLowerCase();
    if (!/^[a-f0-9]{4,64}$/.test(normalized)) {
      throw new BranchForgeError(
        `Invalid object hash or prefix "${hashOrPrefix}" (expected 4-64 hex characters).`,
        {
          code: 'INVALID_HASH_PREFIX',
          hint: 'Provide at least 4 hexadecimal characters of a SHA-256 object hash.'
        }
      );
    }

    if (normalized.length === HASH_HEX_LENGTH) {
      if (!(await this.exists(normalized))) {
        throw new BranchForgeError(`Object not found: ${normalized}`, {
          code: 'OBJECT_NOT_FOUND',
          hint: 'Run "forge verify" to inspect repository integrity.'
        });
      }
      return normalized;
    }

    const bucket = normalized.slice(0, 2);
    const restPrefix = normalized.slice(2);
    const bucketDir = path.join(this.objectsRoot, bucket);

    let entries = [];
    try {
      entries = await fs.readdir(bucketDir, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const matches = entries
      .filter((e) => e.isFile() && /^[a-f0-9]{62}$/.test(e.name) && e.name.startsWith(restPrefix))
      .map((e) => `${bucket}${e.name}`)
      .sort();

    if (matches.length === 0) {
      throw new BranchForgeError(`Object not found matching prefix "${normalized}"`, {
        code: 'OBJECT_NOT_FOUND',
        hint: 'Check the hash prefix or run "forge verify" to list/verify objects.'
      });
    }

    if (matches.length > 1) {
      const preview = matches.slice(0, 5).map((h) => h.slice(0, 12)).join(', ');
      throw new BranchForgeError(
        `Ambiguous hash prefix "${normalized}" matches ${matches.length} objects (${preview}).`,
        {
          code: 'AMBIGUOUS_HASH_PREFIX',
          hint: 'Provide more characters from the SHA-256 hash to uniquely identify one object.'
        }
      );
    }

    return matches[0];
  }

  /**
   * Read and assert an object has the expected type.
   *
   * @param {string} hash
   * @param {string} expectedType
   */
  async _readTyped(hash, expectedType) {
    const obj = await this.readObject(hash);
    if (obj.type !== expectedType) {
      throw new BranchForgeError(`Expected ${expectedType} object for ${hash}, found ${obj.type}`, {
        code: 'TYPE_MISMATCH'
      });
    }
    return obj;
  }

  /**
   * Convenience helper to store raw file bytes as a blob object.
   *
   * @param {Buffer|string} content
   */
  async writeBlob(content) {
    return this.writeObject(OBJECT_TYPES.BLOB, content);
  }

  /**
   * Convenience helper to read and verify a blob object.
   *
   * @param {string} hash
   * @returns {Promise<Buffer>}
   */
  async readBlob(hash) {
    const obj = await this._readTyped(hash, OBJECT_TYPES.BLOB);
    return obj.contentBuffer;
  }

  /**
   * Serialize and store a tree object.
   *
   * @param {Array<{ mode: string, type: string, hash: string, name: string }>} entries
   */
  async writeTree(entries) {
    return this.writeObject(OBJECT_TYPES.TREE, serializeTreeEntries(entries));
  }

  /**
   * Read and parse a tree object.
   *
   * @param {string} hash
   */
  async readTree(hash) {
    const obj = await this._readTyped(hash, OBJECT_TYPES.TREE);
    return parseTreeEntries(obj.contentBuffer);
  }

  /**
   * Serialize and store a commit object.
   *
   * @param {object} commitData
   */
  async writeCommit(commitData) {
    return this.writeObject(OBJECT_TYPES.COMMIT, serializeCommit(commitData));
  }

  /**
   * Read and parse a commit object.
   *
   * @param {string} hash
   */
  async readCommit(hash) {
    const obj = await this._readTyped(hash, OBJECT_TYPES.COMMIT);
    return parseCommit(obj.contentBuffer);
  }

  /**
   * Serialize and store an annotated tag object.
   *
   * @param {object} tagData
   */
  async writeTag(tagData) {
    return this.writeObject(OBJECT_TYPES.TAG, serializeTag(tagData));
  }

  /**
   * Read and parse an annotated tag object.
   *
   * @param {string} hash
   */
  async readTag(hash) {
    const obj = await this._readTyped(hash, OBJECT_TYPES.TAG);
    return parseTag(obj.contentBuffer);
  }

  /**
   * Inspect any object by full hash or unambiguous prefix, returning
   * verified metadata, compressed size, and parsed representation.
   *
   * @param {string} hashOrPrefix
   */
  async inspectObject(hashOrPrefix) {
    const hash = await this.resolveHash(hashOrPrefix);
    const obj = await this.readObject(hash);
    const stat = await fs.stat(this.getObjectPath(hash));

    let parsed = null;
    let binary = false;

    if (obj.type === OBJECT_TYPES.BLOB) {
      binary = isBinaryBuffer(obj.contentBuffer);
      parsed = binary
        ? { binary: true, encoding: 'binary', preview: null }
        : { binary: false, encoding: 'utf8', text: obj.contentBuffer.toString('utf8') };
    } else if (obj.type === OBJECT_TYPES.TREE) {
      parsed = { entries: parseTreeEntries(obj.contentBuffer) };
    } else if (obj.type === OBJECT_TYPES.COMMIT) {
      parsed = parseCommit(obj.contentBuffer);
    } else if (obj.type === OBJECT_TYPES.TAG) {
      parsed = parseTag(obj.contentBuffer);
    }

    return {
      hash: obj.hash,
      type: obj.type,
      byteLength: obj.byteLength,
      compressedLength: stat.size,
      binary,
      parsed
    };
  }

  /**
   * Verify cryptographic integrity, structural validity, and internal
   * referential reachability across all objects in `.forge/objects/`.
   */
  async verifyStore() {
    const hashes = await this.listHashes();
    const hashSet = new Set(hashes);
    const byType = { blob: 0, tree: 0, commit: 0, tag: 0 };
    const corruptObjects = [];
    const missingReferences = [];

    let totalRawBytes = 0;
    let totalCompressedBytes = 0;
    let verifiedObjects = 0;

    for (const hash of hashes) {
      try {
        const stat = await fs.stat(this.getObjectPath(hash));
        totalCompressedBytes += stat.size;

        const obj = await this.readObject(hash);
        totalRawBytes += obj.byteLength;
        byType[obj.type] += 1;
        verifiedObjects += 1;

        if (obj.type === OBJECT_TYPES.TREE) {
          const entries = parseTreeEntries(obj.contentBuffer);
          for (const entry of entries) {
            if (!hashSet.has(entry.hash)) {
              missingReferences.push({
                from: hash,
                fromType: OBJECT_TYPES.TREE,
                missingHash: entry.hash,
                expectedType: entry.type,
                detail: `tree entry "${entry.name}"`
              });
            }
          }
        } else if (obj.type === OBJECT_TYPES.COMMIT) {
          const commit = parseCommit(obj.contentBuffer);
          if (!hashSet.has(commit.tree)) {
            missingReferences.push({
              from: hash,
              fromType: OBJECT_TYPES.COMMIT,
              missingHash: commit.tree,
              expectedType: OBJECT_TYPES.TREE,
              detail: 'commit root tree'
            });
          }
          for (const parentHash of commit.parents) {
            if (!hashSet.has(parentHash)) {
              missingReferences.push({
                from: hash,
                fromType: OBJECT_TYPES.COMMIT,
                missingHash: parentHash,
                expectedType: OBJECT_TYPES.COMMIT,
                detail: 'commit parent'
              });
            }
          }
        } else if (obj.type === OBJECT_TYPES.TAG) {
          const tag = parseTag(obj.contentBuffer);
          if (!hashSet.has(tag.object)) {
            missingReferences.push({
              from: hash,
              fromType: OBJECT_TYPES.TAG,
              missingHash: tag.object,
              expectedType: tag.type,
              detail: `tag "${tag.tag}" target`
            });
          }
        }
      } catch (error) {
        corruptObjects.push({
          hash,
          reason: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return {
      ok: corruptObjects.length === 0 && missingReferences.length === 0,
      totalObjects: hashes.length,
      verifiedObjects,
      byType,
      totalRawBytes,
      totalCompressedBytes,
      corruptObjects,
      missingReferences
    };
  }

  /**
   * List all object hashes currently stored in `.forge/objects/`.
   *
   * @returns {Promise<string[]>}
   */
  async listHashes() {
    const hashes = [];
    let dirs = [];
    try {
      dirs = await fs.readdir(this.objectsRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }

    for (const dirEntry of dirs) {
      if (!dirEntry.isDirectory() || !/^[a-f0-9]{2}$/.test(dirEntry.name)) {
        continue;
      }
      const subDir = path.join(this.objectsRoot, dirEntry.name);
      const files = await fs.readdir(subDir, { withFileTypes: true });
      for (const fileEntry of files) {
        if (fileEntry.isFile() && /^[a-f0-9]{62}$/.test(fileEntry.name)) {
          hashes.push(`${dirEntry.name}${fileEntry.name}`);
        }
      }
    }

    hashes.sort();
    return hashes;
  }
}
