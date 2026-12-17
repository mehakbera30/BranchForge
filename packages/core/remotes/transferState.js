import fs from 'node:fs/promises';
import path from 'node:path';
import { withLock, writeFileAtomic } from '../filesystem/atomic.js';

const SYNC_STATE_FILE = 'sync-state.json';

function getSyncStatePath(forgeDir) {
  return path.join(forgeDir, SYNC_STATE_FILE);
}

async function readSyncStateStore(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
      return parsed;
    }
    return { version: 1, sessions: {} };
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, sessions: {} };
    throw error;
  }
}

function pruneExpired(sessions, now = Date.now()) {
  let pruned = false;
  for (const [key, entry] of Object.entries(sessions)) {
    if (!entry || (entry.expiresAt && new Date(entry.expiresAt).getTime() <= now)) {
      delete sessions[key];
      pruned = true;
    }
  }
  return pruned;
}

export function buildTransferKey(direction, apiRepoBase, ref) {
  return `${direction}:${apiRepoBase}:${ref}`;
}

export async function getTransferState(forgeDir, key) {
  const filePath = getSyncStatePath(forgeDir);
  const store = await readSyncStateStore(filePath);
  const entry = store.sessions[key] || null;
  if (!entry) return null;

  if (entry.expiresAt && new Date(entry.expiresAt).getTime() <= Date.now()) {
    await clearTransferState(forgeDir, key);
    return null;
  }

  return entry;
}

export async function saveTransferState(forgeDir, key, state) {
  const filePath = getSyncStatePath(forgeDir);
  await withLock(filePath, async () => {
    const store = await readSyncStateStore(filePath);
    pruneExpired(store.sessions);
    store.sessions[key] = {
      ...state,
      updatedAt: new Date().toISOString()
    };
    await writeFileAtomic(filePath, `${JSON.stringify(store, null, 2)}\n`);
  });
}

export async function clearTransferState(forgeDir, key) {
  const filePath = getSyncStatePath(forgeDir);
  await withLock(filePath, async () => {
    const store = await readSyncStateStore(filePath);
    const hadKey = Object.prototype.hasOwnProperty.call(store.sessions, key);
    if (hadKey) {
      delete store.sessions[key];
    }
    const pruned = pruneExpired(store.sessions);
    if (hadKey || pruned) {
      await writeFileAtomic(filePath, `${JSON.stringify(store, null, 2)}\n`);
    }
  });
}
