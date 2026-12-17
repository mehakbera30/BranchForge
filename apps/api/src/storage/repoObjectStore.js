import fs from 'node:fs/promises';
import path from 'node:path';
import { ObjectStore } from '@branchforge/core';
import { BranchForgeError } from '@branchforge/shared';

const SAFE_ID_REGEX = /^[A-Za-z0-9_-]+$/;
const SAFE_HASH_REGEX = /^[a-f0-9]{64}$/;

function formatMiB(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${bytes} B`;
}

/**
 * Server-side content-addressable storage manager.
 * Keeps every repository isolated inside `<storageRoot>/repos/<repoId>/objects`
 * with strict path-confinement and configurable byte limits.
 */
export class ServerRepoStorage {
  /**
   * @param {string} storageRoot
   * @param {object} [options]
   * @param {number} [options.maxObjectBytes]
   * @param {number} [options.maxRepoBytes]
   */
  constructor(storageRoot, { maxObjectBytes = 10 * 1024 * 1024, maxRepoBytes = 250 * 1024 * 1024 } = {}) {
    this.storageRoot = path.resolve(storageRoot);
    this.maxObjectBytes = maxObjectBytes;
    this.maxRepoBytes = maxRepoBytes;
  }

  /**
   * Resolve and verify a repository's confined root path.
   *
   * @param {string} repoId
   * @returns {string}
   */
  getRepoDir(repoId) {
    const id = String(repoId || '');
    if (!SAFE_ID_REGEX.test(id)) {
      throw new BranchForgeError(`Invalid repository storage identifier "${id}".`, {
        code: 'INVALID_REPO_ID'
      });
    }
    const reposBase = path.join(this.storageRoot, 'repos');
    const resolved = path.resolve(reposBase, id);
    if (!resolved.startsWith(`${reposBase}${path.sep}`)) {
      throw new BranchForgeError('Storage path escapes designated storage root.', {
        code: 'PATH_TRAVERSAL_BLOCKED'
      });
    }
    return resolved;
  }

  /**
   * Initialize on-disk CAS directories for a repository.
   *
   * @param {string} repoId
   */
  async initRepoStorage(repoId) {
    const objectsDir = path.join(this.getRepoDir(repoId), 'objects');
    await fs.mkdir(objectsDir, { recursive: true });
    return objectsDir;
  }

  /**
   * Return an `ObjectStore` scoped strictly to `repoId`.
   *
   * @param {string} repoId
   * @returns {ObjectStore}
   */
  getObjectStore(repoId) {
    const objectsDir = path.join(this.getRepoDir(repoId), 'objects');
    return new ObjectStore(objectsDir);
  }

  /**
   * Compute total compressed bytes and object count stored for `repoId`.
   *
   * @param {string} repoId
   */
  async measureRepoUsage(repoId) {
    const store = this.getObjectStore(repoId);
    const hashes = await store.listHashes();
    let totalBytes = 0;
    for (const hash of hashes) {
      const stat = await fs.stat(store.getObjectPath(hash));
      totalBytes += stat.size;
    }
    return {
      objectCount: hashes.length,
      storageBytes: totalBytes
    };
  }

  /**
   * Store an object idempotently after enforcing size limits and repository quota.
   *
   * @param {string} repoId
   * @param {'blob'|'tree'|'commit'|'tag'} type
   * @param {Buffer|string} content
   */
  async putObject(repoId, type, content) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    if (buf.length > this.maxObjectBytes) {
      throw new BranchForgeError(
        `Object exceeds maximum allowed size (${formatMiB(buf.length)} > ${formatMiB(this.maxObjectBytes)}).`,
        {
          code: 'OBJECT_TOO_LARGE',
          statusCode: 413,
          hint: `Keep individual files below ${formatMiB(this.maxObjectBytes)} or store large binaries externally.`
        }
      );
    }

    await this.initRepoStorage(repoId);
    const store = this.getObjectStore(repoId);
    const hash = store.hashObject(type, buf);

    if (await store.exists(hash)) {
      const stat = await fs.stat(store.getObjectPath(hash));
      return {
        hash,
        type,
        byteLength: buf.length,
        compressedLength: stat.size,
        reused: true
      };
    }

    const usage = await this.measureRepoUsage(repoId);
    if (usage.storageBytes + buf.length > this.maxRepoBytes) {
      throw new BranchForgeError(
        `Repository storage quota exceeded (${formatMiB(usage.storageBytes + buf.length)} > ${formatMiB(this.maxRepoBytes)}).`,
        {
          code: 'STORAGE_QUOTA_EXCEEDED',
          statusCode: 413,
          hint: 'Remove large unneeded files or request a higher repository quota.'
        }
      );
    }

    return store.writeObject(type, buf);
  }

  /**
   * Resolve and verify a session's temporary chunk staging directory.
   */
  getSessionTempDir(repoId, sessionId) {
    const sid = String(sessionId || '');
    if (!SAFE_ID_REGEX.test(sid)) {
      throw new BranchForgeError(`Invalid transfer session identifier "${sid}".`, {
        code: 'INVALID_SESSION_ID'
      });
    }
    const repoDir = this.getRepoDir(repoId);
    return path.join(repoDir, 'tmp', sid);
  }

  getChunkObjectDir(repoId, sessionId, hash) {
    const normalizedHash = String(hash || '').toLowerCase();
    if (!SAFE_HASH_REGEX.test(normalizedHash)) {
      throw new BranchForgeError(`Invalid object hash "${hash}".`, {
        code: 'INVALID_OBJECT_HASH'
      });
    }
    return path.join(this.getSessionTempDir(repoId, sessionId), normalizedHash);
  }

  async writeChunkPart(repoId, sessionId, hash, chunkIndex, chunkBuffer) {
    const idx = Number(chunkIndex);
    if (!Number.isInteger(idx) || idx < 0) {
      throw new BranchForgeError(`Invalid chunk index ${chunkIndex}.`, {
        code: 'INVALID_CHUNK_INDEX'
      });
    }
    const chunkDir = this.getChunkObjectDir(repoId, sessionId, hash);
    await fs.mkdir(chunkDir, { recursive: true });
    const partPath = path.join(chunkDir, `${idx}.part`);
    const tempPath = `${partPath}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tempPath, chunkBuffer);
    await fs.rename(tempPath, partPath);
    return partPath;
  }

  async listChunkParts(repoId, sessionId, hash) {
    const chunkDir = this.getChunkObjectDir(repoId, sessionId, hash);
    try {
      const entries = await fs.readdir(chunkDir);
      return entries
        .map((name) => /^(\d+)\.part$/.exec(name))
        .filter(Boolean)
        .map((m) => Number.parseInt(m[1], 10))
        .sort((a, b) => a - b);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async assembleChunkedObject(repoId, sessionId, hash, type, totalChunks, expectedTotalBytes) {
    const chunkDir = this.getChunkObjectDir(repoId, sessionId, hash);
    const buffers = [];
    let totalBytes = 0;

    for (let i = 0; i < totalChunks; i += 1) {
      const partPath = path.join(chunkDir, `${i}.part`);
      let partBuf;
      try {
        partBuf = await fs.readFile(partPath);
      } catch (error) {
        if (error.code === 'ENOENT') {
          throw new BranchForgeError(`Missing chunk ${i} of ${totalChunks} for object ${hash}.`, {
            code: 'MISSING_CHUNK'
          });
        }
        throw error;
      }
      totalBytes += partBuf.length;
      if (totalBytes > this.maxObjectBytes) {
        throw new BranchForgeError(
          `Assembled object exceeds maximum allowed size (${formatMiB(totalBytes)} > ${formatMiB(this.maxObjectBytes)}).`,
          {
            code: 'OBJECT_TOO_LARGE',
            statusCode: 413
          }
        );
      }
      buffers.push(partBuf);
    }

    if (expectedTotalBytes !== undefined && totalBytes !== expectedTotalBytes) {
      throw new BranchForgeError(
        `Chunked object size mismatch for ${hash}: expected ${expectedTotalBytes} bytes, received ${totalBytes} bytes.`,
        { code: 'CHUNK_SIZE_MISMATCH' }
      );
    }

    const fullBuffer = Buffer.concat(buffers, totalBytes);
    const store = this.getObjectStore(repoId);
    const computedHash = store.hashObject(type, fullBuffer);
    if (computedHash !== hash.toLowerCase()) {
      throw new BranchForgeError(
        `Transfer integrity check failed for ${hash}: computed ${computedHash}.`,
        { code: 'CORRUPT_TRANSFER_OBJECT' }
      );
    }

    const stored = await this.putObject(repoId, type, fullBuffer);
    await fs.rm(chunkDir, { recursive: true, force: true });
    return stored;
  }

  async cleanupSessionTemp(repoId, sessionId) {
    try {
      const sessionDir = this.getSessionTempDir(repoId, sessionId);
      await fs.rm(sessionDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }

  /**
   * Remove a repository's CAS storage directory safely.
   *
   * @param {string} repoId
   */
  async deleteRepoStorage(repoId) {
    const repoDir = this.getRepoDir(repoId);
    await fs.rm(repoDir, { recursive: true, force: true });
  }
}
