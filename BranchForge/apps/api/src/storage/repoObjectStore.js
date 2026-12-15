import fs from 'node:fs/promises';
import path from 'node:path';
import { ObjectStore } from '@branchforge/core';
import { BranchForgeError } from '@branchforge/shared';

const SAFE_ID_REGEX = /^[A-Za-z0-9_-]+$/;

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
    this._usageCache = new Map();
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
    const statUsage = {
      objectCount: hashes.length,
      storageBytes: totalBytes
    };
    this._usageCache.set(String(repoId), { ...statUsage });
    return statUsage;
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
        `Object exceeds maximum allowed size (${buf.length} > ${this.maxObjectBytes} bytes).`,
        { code: 'OBJECT_TOO_LARGE' }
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

    const key = String(repoId);
    const usage = this._usageCache.get(key) || (await this.measureRepoUsage(repoId));
    if (usage.storageBytes + buf.length > this.maxRepoBytes) {
      throw new BranchForgeError('Repository storage quota exceeded.', {
        code: 'STORAGE_QUOTA_EXCEEDED'
      });
    }

    const written = await store.writeObject(type, buf);
    if (!written.reused) {
      usage.objectCount += 1;
      usage.storageBytes += written.compressedLength;
      this._usageCache.set(key, usage);
    }
    return written;
  }

  /**
   * Remove a repository's CAS storage directory safely.
   *
   * @param {string} repoId
   */
  async deleteRepoStorage(repoId) {
    this._usageCache.delete(String(repoId));
    const repoDir = this.getRepoDir(repoId);
    await fs.rm(repoDir, { recursive: true, force: true });
  }
}
