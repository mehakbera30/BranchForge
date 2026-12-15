import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HEAD_FILE, INDEX_FILE, OBJECTS_DIR, REFS_DIR, LockError } from '@branchforge/shared';
import { acquireLock, cleanupStaleTempFiles, isProcessAlive, writeFileAtomic } from './atomic.js';
import { openRepository } from '../repository/locator.js';

const JOURNAL_FILE = 'journal.json';
const OPERATION_LOCK_TARGET = 'operation';

const lockContext = new AsyncLocalStorage();

/**
 * Run `fn` under an exclusive repository-level operation lock (`.forge/operation.lock`),
 * supporting safe async re-entrancy within the same operation call stack.
 *
 * @template T
 * @param {string} forgeDir
 * @param {string} operationName
 * @param {() => Promise<T>} fn
 * @param {object} [options]
 * @returns {Promise<T>}
 */
export async function withRepoOperationLock(forgeDir, operationName, fn, options = {}) {
  const normalized = path.resolve(forgeDir);
  const held = lockContext.getStore();
  if (held && held.has(normalized)) {
    return fn();
  }

  const release = await acquireLock(path.join(normalized, OPERATION_LOCK_TARGET), {
    operation: operationName,
    staleMs: options.staleMs ?? 30_000
  });

  const nextSet = new Set(held ? [...held] : []);
  nextSet.add(normalized);

  try {
    return await lockContext.run(nextSet, fn);
  } finally {
    await release();
  }
}

/**
 * Write an atomic operation journal before mutating HEAD, refs, or index.
 *
 * @param {string} forgeDir
 * @param {string} operation
 * @param {string[]} [refPaths=[]]
 * @returns {Promise<string>} Journal ID
 */
export async function beginOperationJournal(forgeDir, operation, refPaths = []) {
  const journalPath = path.join(forgeDir, JOURNAL_FILE);
  const id = crypto.randomBytes(8).toString('hex');

  let headRaw = null;
  try {
    headRaw = await fs.readFile(path.join(forgeDir, HEAD_FILE), 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  let indexRaw = null;
  try {
    indexRaw = await fs.readFile(path.join(forgeDir, INDEX_FILE), 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const refs = {};
  for (const refPath of refPaths) {
    if (!refPath) continue;
    try {
      refs[refPath] = await fs.readFile(path.join(forgeDir, refPath), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') refs[refPath] = null;
      else throw err;
    }
  }

  await writeFileAtomic(
    journalPath,
    `${JSON.stringify(
      {
        id,
        operation,
        pid: process.pid,
        startedAt: new Date().toISOString(),
        headRaw,
        indexRaw,
        refs
      },
      null,
      2
    )}\n`
  );

  return id;
}

/**
 * Clear the active operation journal after an operation completes cleanly.
 *
 * @param {string} forgeDir
 * @param {string} [journalId]
 */
export async function completeOperationJournal(forgeDir, journalId = null) {
  const journalPath = path.join(forgeDir, JOURNAL_FILE);
  if (journalId) {
    try {
      const existing = JSON.parse(await fs.readFile(journalPath, 'utf8'));
      if (existing.id && existing.id !== journalId) return;
    } catch {
      return;
    }
  }
  await fs.rm(journalPath, { force: true });
}

/**
 * Inspect whether an interrupted operation journal exists.
 *
 * @param {string} forgeDir
 */
export async function readOperationJournal(forgeDir) {
  const journalPath = path.join(forgeDir, JOURNAL_FILE);
  try {
    const raw = await fs.readFile(journalPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return { corrupt: true, rawError: err.message };
  }
}

/**
 * Recover a repository after an interrupted operation or crashed process:
 *  - Clears stale `.lock` files belonging to dead processes
 *  - Removes orphaned `.tmp-*` files in `.forge/` and `.forge/objects/`
 *  - Rolls back incomplete metadata recorded in `.forge/journal.json`
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function recoverRepository(startDir = process.cwd()) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const opLockPath = path.join(forgeDir, `${OPERATION_LOCK_TARGET}.lock`);

  // Check if a live process currently owns the operation lock
  try {
    const lockRaw = await fs.readFile(opLockPath, 'utf8');
    const lockInfo = JSON.parse(lockRaw);
    if (lockInfo?.pid && lockInfo.pid !== process.pid && isProcessAlive(lockInfo.pid)) {
      throw new LockError(
        opLockPath,
        `active operation "${lockInfo.operation || 'unknown'}" running under pid ${lockInfo.pid}`
      );
    }
  } catch (err) {
    if (err instanceof LockError) throw err;
  }

  const clearedLocks = [];
  const cleanLocksIn = async (dir) => {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await cleanLocksIn(full);
      } else if (entry.isFile() && entry.name.endsWith('.lock')) {
        let shouldClear = true;
        try {
          const info = JSON.parse(await fs.readFile(full, 'utf8'));
          if (info?.pid && info.pid !== process.pid && isProcessAlive(info.pid)) {
            shouldClear = false;
          }
        } catch {
          shouldClear = true;
        }
        if (shouldClear) {
          await fs.rm(full, { force: true });
          clearedLocks.push(path.relative(forgeDir, full));
        }
      }
    }
  };
  await cleanLocksIn(forgeDir);

  const cleanedTempFiles = [
    ...(await cleanupStaleTempFiles(forgeDir)),
    ...(await cleanupStaleTempFiles(path.join(forgeDir, OBJECTS_DIR)))
  ];

  const journal = await readOperationJournal(forgeDir);
  let recoveredJournal = null;

  if (journal) {
    if (!journal.corrupt) {
      if (journal.headRaw !== null && journal.headRaw !== undefined) {
        await writeFileAtomic(path.join(forgeDir, HEAD_FILE), journal.headRaw);
      }
      if (journal.indexRaw !== null && journal.indexRaw !== undefined) {
        await writeFileAtomic(path.join(forgeDir, INDEX_FILE), journal.indexRaw);
      } else if (journal.indexRaw === null) {
        await fs.rm(path.join(forgeDir, INDEX_FILE), { force: true });
      }
      if (journal.refs && typeof journal.refs === 'object') {
        for (const [refPath, refContent] of Object.entries(journal.refs)) {
          if (!refPath.startsWith(`${REFS_DIR}/`)) continue;
          const target = path.join(forgeDir, refPath);
          if (refContent === null) {
            await fs.rm(target, { force: true });
          } else if (typeof refContent === 'string') {
            await writeFileAtomic(target, refContent);
          }
        }
      }
      recoveredJournal = {
        operation: journal.operation,
        startedAt: journal.startedAt,
        restoredRefs: Object.keys(journal.refs || {})
      };
    } else {
      recoveredJournal = { operation: 'corrupt-journal', restoredRefs: [] };
    }
    await fs.rm(path.join(forgeDir, JOURNAL_FILE), { force: true });
  }

  return {
    repoRoot,
    recovered: Boolean(recoveredJournal || cleanedTempFiles.length > 0 || clearedLocks.length > 0),
    recoveredJournal,
    cleanedTempFiles: [...new Set(cleanedTempFiles)],
    clearedLocks
  };
}
