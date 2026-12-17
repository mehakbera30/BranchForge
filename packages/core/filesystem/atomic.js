import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { LockError } from '@branchforge/shared';

/**
 * Write data to a target path atomically by writing to a sibling temporary
 * file and renaming it into place. Prevents half-written files on crashes.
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

    await fs.rename(tempPath, targetPath);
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
 * @returns {Promise<() => Promise<void>>} Release callback
 */
export async function acquireLock(targetPath, { staleMs = 30_000 } = {}) {
  const lockPath = `${targetPath}.lock`;
  await fs.mkdir(path.dirname(lockPath), { recursive: true });

  const payload = JSON.stringify({
    pid: process.pid,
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
      throw new LockError(lockPath, 'lock file already exists');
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
    return false;
  }
}

function isProcessAlive(pid) {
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
