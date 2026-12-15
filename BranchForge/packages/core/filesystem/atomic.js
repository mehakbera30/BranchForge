import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { LockError } from '@branchforge/shared';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Write data to a target path atomically by writing to a sibling temporary
 * file and renaming it into place. Prevents half-written files on crashes.
 * Retries transient Windows EPERM/EBUSY rename locks with short backoff.
 *
 * @param {string} targetPath
 * @param {Buffer|string} data
 * @param {object} [options]
 * @param {string} [options.encoding]
 */
export async function writeFileAtomic(targetPath, data, options = {}) {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });

  const suffix = crypto.randomBytes(6).toString('hex');
  const tempPath = path.join(dir, `.tmp-${path.basename(targetPath)}-${process.pid}-${suffix}`);

  try {
    const handle = await fs.open(tempPath, 'w');
    try {
      if (Buffer.isBuffer(data)) {
        await handle.writeFile(data);
      } else {
        await handle.writeFile(data, options.encoding ?? 'utf8');
      }
      await handle.sync();
    } finally {
      await handle.close();
    }

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await fs.rename(tempPath, targetPath);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if ((err.code === 'EPERM' || err.code === 'EBUSY') && attempt < 3) {
          await sleep(10 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Acquire an exclusive lockfile (<targetPath>.lock) using O_CREAT | O_EXCL ('wx').
 * Detects stale locks older than `staleMs` if the owning PID is no longer alive.
 *
 * @param {string} targetPath
 * @param {object} [options]
 * @param {number} [options.staleMs=30000]
 * @param {string} [options.operation]
 * @returns {Promise<() => Promise<void>>} Release callback
 */
export async function acquireLock(targetPath, { staleMs = 30_000, operation = null } = {}) {
  const lockPath = `${targetPath}.lock`;
  await fs.mkdir(path.dirname(lockPath), { recursive: true });

  const payload = JSON.stringify({
    pid: process.pid,
    operation,
    createdAt: Date.now()
  });

  try {
    const handle = await fs.open(lockPath, 'wx');
    await handle.writeFile(payload, 'utf8');
    await handle.close();
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw new LockError(lockPath, error.message);
    }

    const cleared = await tryClearStaleLock(lockPath, staleMs);
    if (!cleared) {
      let holderDetail = 'lock file already exists';
      try {
        const existing = JSON.parse(await fs.readFile(lockPath, 'utf8'));
        if (existing?.operation) {
          holderDetail = `locked by "${existing.operation}" (pid ${existing.pid || 'unknown'})`;
        }
      } catch {
        // Keep default detail
      }
      throw new LockError(lockPath, holderDetail);
    }

    try {
      const retryHandle = await fs.open(lockPath, 'wx');
      await retryHandle.writeFile(payload, 'utf8');
      await retryHandle.close();
    } catch (retryError) {
      throw new LockError(lockPath, retryError.message);
    }
  }

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await fs.rm(lockPath, { force: true });
  };
}

async function tryClearStaleLock(lockPath, staleMs) {
  try {
    const raw = await fs.readFile(lockPath, 'utf8');
    const info = JSON.parse(raw);
    const age = Date.now() - Number(info.createdAt || 0);
    if (age < staleMs) return false;

    if (info.pid && isProcessAlive(info.pid)) {
      return false;
    }

    await fs.rm(lockPath, { force: true });
    return true;
  } catch {
    try {
      const stat = await fs.stat(lockPath);
      if (Date.now() - stat.mtimeMs >= staleMs) {
        await fs.rm(lockPath, { force: true });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
}

export function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Execute an async operation while holding an exclusive lock on `targetPath`.
 *
 * @template T
 * @param {string} targetPath
 * @param {() => Promise<T>} fn
 * @param {object} [options]
 * @returns {Promise<T>}
 */
export async function withLock(targetPath, fn, options = {}) {
  const release = await acquireLock(targetPath, options);
  try {
    return await fn();
  } finally {
    await release();
  }
}

/**
 * Remove leftover `.tmp-*` files created by interrupted atomic writes.
 *
 * @param {string} rootDir
 * @param {object} [options]
 * @param {number} [options.minAgeMs=0]
 * @returns {Promise<string[]>} Removed relative paths
 */
export async function cleanupStaleTempFiles(rootDir, { minAgeMs = 0 } = {}) {
  const removed = [];
  const now = Date.now();

  async function walk(dir) {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.startsWith('.tmp-')) {
        try {
          if (minAgeMs > 0) {
            const st = await fs.stat(full);
            if (now - st.mtimeMs < minAgeMs) continue;
          }
          await fs.rm(full, { force: true });
          removed.push(path.relative(rootDir, full));
        } catch {
          // Ignore transient unlink errors
        }
      }
    }
  }

  await walk(rootDir);
  return removed;
}
