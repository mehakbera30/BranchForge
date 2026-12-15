import fs from 'node:fs/promises';
import path from 'node:path';
import {
  HEAD_FILE,
  HEADS_DIR,
  LOGS_DIR,
  REFS_DIR,
  TAGS_DIR,
  BranchForgeError
} from '@branchforge/shared';
import { withLock, writeFileAtomic } from '../filesystem/atomic.js';
import { assertValidHash } from '../objects/hash.js';

/**
 * Read a reference file relative to `.forge/` (e.g. `refs/heads/main`).
 * Returns null if the ref does not yet point to any commit (unborn branch).
 *
 * @param {string} forgeDir
 * @param {string} refPath
 * @returns {Promise<string|null>}
 */
export async function readRef(forgeDir, refPath) {
  const fullPath = path.join(forgeDir, refPath);
  try {
    const content = (await fs.readFile(fullPath, 'utf8')).trim();
    return content || null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Resolve `.forge/HEAD` into symbolic or detached state.
 *
 * @param {string} forgeDir
 * @returns {Promise<{ symbolic: boolean, ref: string|null, branch: string|null, hash: string|null }>}
 */
export async function readHead(forgeDir) {
  const headPath = path.join(forgeDir, HEAD_FILE);
  let raw;
  try {
    raw = (await fs.readFile(headPath, 'utf8')).trim();
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new BranchForgeError('Missing HEAD file in .forge directory.', {
        code: 'CORRUPT_HEAD',
        hint: 'Re-run "forge init" or restore .forge/HEAD (e.g., "ref: refs/heads/main").'
      });
    }
    throw error;
  }

  if (raw.startsWith('ref: ')) {
    const ref = raw.slice(5).trim();
    const prefix = `${REFS_DIR}/${HEADS_DIR}/`;
    const branch = ref.startsWith(prefix) ? ref.slice(prefix.length) : null;
    const hash = await readRef(forgeDir, ref);
    return {
      symbolic: true,
      ref,
      branch,
      hash
    };
  }

  if (/^[a-f0-9]{64}$/.test(raw)) {
    return {
      symbolic: false,
      ref: null,
      branch: null,
      hash: raw
    };
  }

  throw new BranchForgeError(`Malformed HEAD contents: "${raw}"`, {
    code: 'CORRUPT_HEAD',
    hint: 'Ensure .forge/HEAD contains "ref: refs/heads/<branch>" or a valid 64-char SHA-256 commit hash.'
  });
}

/**
 * Update `.forge/HEAD` atomically to point to a symbolic branch reference.
 *
 * @param {string} forgeDir
 * @param {string} refPath e.g. `refs/heads/main`
 */
export async function writeSymbolicHead(forgeDir, refPath) {
  const headPath = path.join(forgeDir, HEAD_FILE);
  await withLock(headPath, async () => {
    await writeFileAtomic(headPath, `ref: ${refPath}\n`);
  });
}

/**
 * Update `.forge/HEAD` atomically to a detached commit hash.
 *
 * @param {string} forgeDir
 * @param {string} hash
 */
export async function writeDetachedHead(forgeDir, hash) {
  const validHash = assertValidHash(hash);
  const headPath = path.join(forgeDir, HEAD_FILE);
  await withLock(headPath, async () => {
    await writeFileAtomic(headPath, `${validHash}\n`);
  });
}

/**
 * Atomically update a reference file relative to `.forge/` (e.g. `refs/heads/main`).
 *
 * @param {string} forgeDir
 * @param {string} refPath
 * @param {string} hash
 */
export async function writeRef(forgeDir, refPath, hash) {
  const validHash = assertValidHash(hash);
  const fullPath = path.join(forgeDir, refPath);
  await withLock(fullPath, async () => {
    await writeFileAtomic(fullPath, `${validHash}\n`);
  });
}

/**
 * Atomically update a local reference only if its current hash matches `expectedOldHash`.
 * Prevents lost updates when concurrent operations race on the same branch/tag ref.
 *
 * @param {string} forgeDir
 * @param {string} refPath
 * @param {string|null} expectedOldHash
 * @param {string} newHash
 * @returns {Promise<{ ok: boolean, currentHash: string|null, newHash?: string }>}
 */
export async function compareAndSwapLocalRef(forgeDir, refPath, expectedOldHash, newHash) {
  const validHash = assertValidHash(newHash);
  const fullPath = path.join(forgeDir, refPath);
  const maxAttempts = 15;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await withLock(fullPath, async () => {
        const currentHash = await readRef(forgeDir, refPath);
        if ((currentHash || null) !== (expectedOldHash || null)) {
          return { ok: false, currentHash };
        }
        await writeFileAtomic(fullPath, `${validHash}\n`);
        return { ok: true, currentHash, newHash: validHash };
      });
    } catch (err) {
      if (err.code === 'LOCK_ERROR' && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 15));
        continue;
      }
      throw err;
    }
  }
}

async function walkRefDir(dirPath, prefix) {
  const results = [];
  let entries = [];
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return results;
    throw error;
  }

  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...(await walkRefDir(full, rel)));
    } else if (entry.isFile() && !entry.name.endsWith('.lock')) {
      const hash = (await fs.readFile(full, 'utf8')).trim();
      if (/^[a-f0-9]{64}$/.test(hash)) {
        results.push({ name: rel, hash });
      }
    }
  }
  return results;
}

/**
 * List branch and tag references along with their target hashes.
 *
 * @param {string} forgeDir
 */
export async function listRefs(forgeDir) {
  const branches = await walkRefDir(path.join(forgeDir, REFS_DIR, HEADS_DIR), '');
  const tags = await walkRefDir(path.join(forgeDir, REFS_DIR, TAGS_DIR), '');
  return { branches, tags };
}

/**
 * Resolve a revision specifier (`HEAD`, branch name, tag name, or hash/prefix)
 * into a full 64-char object hash (or null for unborn HEAD).
 *
 * @param {string} forgeDir
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {string} [rev='HEAD']
 * @returns {Promise<string|null>}
 */
export async function resolveRevision(forgeDir, objectStore, rev = 'HEAD') {
  if (!rev || rev === 'HEAD') {
    const head = await readHead(forgeDir);
    return head.hash;
  }

  const branchHash = await readRef(forgeDir, `${REFS_DIR}/${HEADS_DIR}/${rev}`);
  if (branchHash) return branchHash;

  const tagHash = await readRef(forgeDir, `${REFS_DIR}/${TAGS_DIR}/${rev}`);
  if (tagHash) return tagHash;

  if (rev.startsWith(`${REFS_DIR}/`)) {
    const direct = await readRef(forgeDir, rev);
    if (direct) return direct;
  }

  return objectStore.resolveHash(rev);
}

/**
 * Append a structured reflog line under `.forge/logs/`.
 *
 * @param {string} forgeDir
 * @param {string} logRelPath e.g. `HEAD` or `refs/heads/main`
 * @param {object} entry
 */
export async function appendReflog(forgeDir, logRelPath, { oldHash, newHash, author, timestamp, action }) {
  const logPath = path.join(forgeDir, LOGS_DIR, logRelPath);
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  const prev = oldHash || '0'.repeat(64);
  const line = `${prev} ${newHash} ${author} ${timestamp}\t${action}\n`;
  await fs.appendFile(logPath, line, 'utf8');
}
