import { isAncestor } from '../branches/ancestors.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  HEADS_DIR,
  REFS_DIR,
  REMOTES_DIR,
  TAGS_DIR,
  BranchForgeError
} from '@branchforge/shared';
import {
  chunkItems,
  collectReachableObjects,
  decodeAndVerifyTransferObject,
  encodeTransferObject,
  parseRemoteUrl,
  verifyObjectClosure
} from '@branchforge/sync-protocol';
import { checkoutTarget } from '../branches/checkout.js';
import { mergeBranch } from '../branches/merge.js';
import { writeFileAtomic } from '../filesystem/atomic.js';
import { withRepoOperationLock } from '../filesystem/journal.js';
import { listRefs, readHead, readRef, writeRef, writeSymbolicHead } from '../refs/head.js';
import { initRepository } from '../repository/init.js';
import { openRepository } from '../repository/locator.js';
import { addRemote, getRemote } from './config.js';
import { getCredential, removeCredential, saveCredential } from './credentials.js';

const SYNC_STATE_FILE = 'sync-state.json';
const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new BranchForgeError('Transfer cancelled by caller.', {
      code: 'TRANSFER_CANCELLED',
      hint: 'Re-run the sync command to resume or start a fresh transfer.'
    });
  }
}

async function readSyncState(forgeDir) {
  try {
    const raw = await fs.readFile(path.join(forgeDir, SYNC_STATE_FILE), 'utf8');
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

async function savePendingPushSession(forgeDir, key, sessionInfo) {
  const state = await readSyncState(forgeDir);
  state[key] = sessionInfo;
  await writeFileAtomic(path.join(forgeDir, SYNC_STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

async function clearPendingPushSession(forgeDir, key) {
  const state = await readSyncState(forgeDir);
  if (!(key in state)) return;
  delete state[key];
  if (Object.keys(state).length === 0) {
    await fs.rm(path.join(forgeDir, SYNC_STATE_FILE), { force: true });
  } else {
    await writeFileAtomic(path.join(forgeDir, SYNC_STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
  }
}

async function apiJson(
  url,
  { method = 'GET', token = null, body = null, signal = null, maxRetries = 2 } = {}
) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let attempt = 0;
  while (true) {
    assertNotAborted(signal);
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: signal || undefined
      });
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw new BranchForgeError('Transfer cancelled by caller.', {
          code: 'TRANSFER_CANCELLED'
        });
      }
      if (attempt < maxRetries) {
        attempt += 1;
        await sleep(50 * attempt);
        continue;
      }
      throw new BranchForgeError(`Unable to reach remote server at ${url}: ${error.message}`, {
        code: 'REMOTE_UNREACHABLE',
        hint: 'Verify the BranchForge server is running and retry the command.'
      });
    }

    if (TRANSIENT_HTTP_STATUSES.has(response.status) && attempt < maxRetries) {
      attempt += 1;
      await sleep(50 * attempt);
      continue;
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw new BranchForgeError(
        data?.message || `Remote request failed with HTTP ${response.status}`,
        {
          code: data?.code || `HTTP_${response.status}`,
          hint:
            data?.hint || (response.status === 413 ? 'Reduce the upload size and retry.' : '') ||
            (response.status === 401 ? 'Run "forge login" to authenticate your CLI session.' : '')
        }
      );
    }

    return data;
  }
}

/**
 * Authenticate CLI credentials against a BranchForge server and save the PAT.
 */
export async function loginRemote({
  originUrl = 'http://localhost:4000',
  identifier,
  password,
  token,
  tokenName = 'BranchForge CLI'
}) {
  const origin = new URL(originUrl).origin;

  if (token) {
    const me = await apiJson(`${origin}/api/auth/me`, { token });
    await saveCredential(origin, {
      username: me.user.username,
      token,
      tokenId: null,
      expiresAt: null
    });
    return { origin, username: me.user.username, authType: me.authType };
  }

  if (!identifier || !password) {
    throw new BranchForgeError('Username/email and password (or --token) are required.', {
      code: 'CREDENTIALS_REQUIRED'
    });
  }

  const res = await apiJson(`${origin}/api/auth/cli/login`, {
    method: 'POST',
    body: { identifier, password, tokenName }
  });

  await saveCredential(origin, {
    username: res.user.username,
    token: res.token,
    tokenId: res.tokenId,
    prefix: res.prefix,
    expiresAt: res.expiresAt
  });

  return {
    origin,
    username: res.user.username,
    prefix: res.prefix,
    expiresAt: res.expiresAt
  };
}

/**
 * Remove stored CLI credentials for `originUrl` and best-effort revoke the server PAT.
 */
export async function logoutRemote({ originUrl = 'http://localhost:4000' } = {}) {
  const origin = new URL(originUrl).origin;
  const removed = await removeCredential(origin);

  if (removed?.token && removed?.tokenId) {
    await apiJson(`${origin}/api/auth/tokens/${removed.tokenId}`, {
      method: 'DELETE',
      token: removed.token,
      maxRetries: 0
    }).catch(() => {});
  }

  return { origin, loggedOut: Boolean(removed), username: removed?.username || null };
}

async function resolveToken(origin, explicitToken) {
  if (explicitToken) return explicitToken;
  const cred = await getCredential(origin);
  return cred?.token || null;
}

/**
 * Fetch remote refs and incremental missing objects from `remoteName`.
 */
export async function fetchRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  { token: explicitToken, onProgress, signal, maxRetries = 2 } = {}
) {
  const startedAt = Date.now();
  const { forgeDir, objectStore } = await openRepository(startDir);
  const remote = await getRemote(startDir, remoteName);
  const token = await resolveToken(remote.origin, explicitToken);

  const refsPayload = await apiJson(`${remote.apiRepoBase}/sync/refs`, {
    token,
    signal,
    maxRetries
  });
  const remoteRefs = refsPayload.refs || [];

  const wantHashes = [...new Set(remoteRefs.map((r) => r.hash))];
  const { branches, tags } = await listRefs(forgeDir);
  const haveHashes = [
    ...branches.map((b) => b.hash),
    ...tags.map((t) => t.hash)
  ];

  // Also include existing remote-tracking refs as known haves
  for (const r of remoteRefs) {
    if (r.name.startsWith('refs/heads/')) {
      const branch = r.name.slice('refs/heads/'.length);
      const localTracking = await readRef(forgeDir, `${REFS_DIR}/${REMOTES_DIR}/${remoteName}/${branch}`);
      if (localTracking) haveHashes.push(localTracking);
    }
  }

  let objectsFetched = 0;
  let bytesTransferred = 0;

  if (wantHashes.length > 0) {
    const neg = await apiJson(`${remote.apiRepoBase}/sync/negotiate`, {
      method: 'POST',
      token,
      signal,
      maxRetries,
      body: { direction: 'fetch', wantHashes, haveHashes }
    });

    const missing = neg.missingHashes || [];
    const batches = chunkItems(missing);

    for (const batch of batches) {
      assertNotAborted(signal);
      const batchRes = await apiJson(`${remote.apiRepoBase}/sync/objects/fetch`, {
        method: 'POST',
        token,
        signal,
        maxRetries,
        body: { hashes: batch }
      });

      for (const item of batchRes.objects || []) {
        const contentBuf = decodeAndVerifyTransferObject(objectStore, item);
        await objectStore.writeObject(item.type, contentBuf);
        objectsFetched += 1;
        bytesTransferred += contentBuf.length;
      }

      if (onProgress) {
        onProgress({ phase: 'fetch', transferred: objectsFetched, total: missing.length, bytes: bytesTransferred });
      }
      assertNotAborted(signal);
    }

    assertNotAborted(signal);
    for (const tipHash of wantHashes) {
      await verifyObjectClosure(objectStore, tipHash);
    }
  }

  const refsUpdated = [];
  await withRepoOperationLock(forgeDir, `fetch:${remoteName}`, async () => {
    for (const r of remoteRefs) {
      if (r.name.startsWith(`${REFS_DIR}/${HEADS_DIR}/`)) {
        const branch = r.name.slice(`${REFS_DIR}/${HEADS_DIR}/`.length);
        const localTrackingRef = `${REFS_DIR}/${REMOTES_DIR}/${remoteName}/${branch}`;
        await writeRef(forgeDir, localTrackingRef, r.hash);
        refsUpdated.push({ remoteRef: r.name, localRef: localTrackingRef, hash: r.hash });
      } else if (r.name.startsWith(`${REFS_DIR}/${TAGS_DIR}/`)) {
        await writeRef(forgeDir, r.name, r.hash);
        refsUpdated.push({ remoteRef: r.name, localRef: r.name, hash: r.hash });
      }
    }
  });

  return {
    remote: remoteName,
    url: remote.url,
    defaultBranch: refsPayload.defaultBranch,
    refsUpdated,
    objectsFetched,
    bytesTransferred,
    durationMs: Date.now() - startedAt
  };
}

/**
 * Push a local branch to `remoteName` using incremental negotiation, batched
 * uploads, resumable sessions, and atomic CAS reference updates.
 */
export async function pushRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  branchName = null,
  { force = false, token: explicitToken, onProgress, signal, maxRetries = 2 } = {}
) {
  const startedAt = Date.now();
  const { forgeDir, objectStore } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const targetBranch = branchName || head.branch;

  if (!targetBranch) {
    throw new BranchForgeError('Specify a branch to push (HEAD is detached).', {
      code: 'BRANCH_REQUIRED'
    });
  }

  const localRef = `${REFS_DIR}/${HEADS_DIR}/${targetBranch}`;
  const localTip = await readRef(forgeDir, localRef);
  if (!localTip) {
    throw new BranchForgeError(`Local branch "${targetBranch}" has no commits to push.`, {
      code: 'UNBORN_BRANCH'
    });
  }

  const remote = await getRemote(startDir, remoteName);
  const token = await resolveToken(remote.origin, explicitToken);
  if (!token) {
    throw new BranchForgeError(`Not authenticated for ${remote.origin}.`, {
      code: 'AUTH_REQUIRED',
      hint: `Run "forge login --url ${remote.origin}" first.`
    });
  }

  const stateKey = `${remote.apiRepoBase}::${localRef}::${localTip}`;
  const syncState = await readSyncState(forgeDir);
  const savedSessionId = syncState[stateKey]?.sessionId || null;

  const refsPayload = await apiJson(`${remote.apiRepoBase}/sync/refs`, {
    token,
    signal,
    maxRetries
  });
  const remoteTip = refsPayload.refs?.find(r => r.name === localRef)?.hash ?? null;
  if (!force && remoteTip && !(await isAncestor(objectStore, remoteTip, localTip))) {
    throw new BranchForgeError('Push rejected before upload. The remote branch has commits missing locally.', {
      code: 'NON_FAST_FORWARD',
      hint: `Run "forge fetch ${remoteName}", integrate ${remoteName}/${targetBranch}, then retry the push.`
    });
  }
  const remoteHaveHashes = (refsPayload.refs || []).map((r) => r.hash);
  const candidateHashes = await collectReachableObjects(objectStore, [localTip], remoteHaveHashes);

  let neg;
  try {
    neg = await apiJson(`${remote.apiRepoBase}/sync/negotiate`, {
      method: 'POST',
      token,
      signal,
      maxRetries,
      body: {
        direction: 'push', expectedRemoteTip: remoteTip,
        ref: localRef,
        newHash: localTip,
        force: Boolean(force),
        candidateHashes,
        resumeSessionId: savedSessionId
      }
    });
  } catch (err) {
    if (err.code === 'SESSION_EXPIRED' && savedSessionId) {
      await clearPendingPushSession(forgeDir, stateKey);
      neg = await apiJson(`${remote.apiRepoBase}/sync/negotiate`, {
        method: 'POST',
        token,
        signal,
        maxRetries,
        body: {
          direction: 'push', expectedRemoteTip: remoteTip,
          ref: localRef,
          newHash: localTip,
          force: Boolean(force),
          candidateHashes
        }
      });
    } else {
      throw err;
    }
  }

  await savePendingPushSession(forgeDir, stateKey, {
    sessionId: neg.sessionId,
    ref: localRef,
    newHash: localTip,
    updatedAt: new Date().toISOString()
  });

  const missing = neg.missingHashes || [];
  const batches = chunkItems(missing);
  let transferred = 0;
  let bytes = 0;

  try {
    for (const batch of batches) {
      assertNotAborted(signal);
      let encoded = [];
      let size = 0;
      async function flush() {
        if (!encoded.length) return;
        await apiJson(`${remote.apiRepoBase}/sync/objects/batch`, {
          method: 'POST', token, signal, maxRetries,
          body: { sessionId: neg.sessionId, objects: encoded }
        });
        transferred += encoded.length;
        onProgress?.({ phase: 'push', transferred, total: missing.length, bytes });
        encoded = [];
        size = 0;
      }
      for (const hash of batch) {
        assertNotAborted(signal);
        const item = await encodeTransferObject(objectStore, hash);
        const length = Buffer.byteLength(JSON.stringify(item)) + 1;
        if (size + length > 2 * 1024 * 1024 - 1024) await flush();
        bytes += item.byteLength;
        encoded.push(item);
        size += length;
      }
      await flush();
      assertNotAborted(signal);
    }

    assertNotAborted(signal);
    const commitRes = await apiJson(`${remote.apiRepoBase}/sync/push/commit`, {
      method: 'POST',
      token,
      signal,
      maxRetries,
      body: {
        sessionId: neg.sessionId,
        ref: localRef,
        expectedOldHash: neg.expectedOldHash,
        newHash: localTip,
        force: Boolean(force)
      }
    });

    await clearPendingPushSession(forgeDir, stateKey);
    await writeRef(forgeDir, `${REFS_DIR}/${REMOTES_DIR}/${remoteName}/${targetBranch}`, localTip);

    return {
      remote: remoteName,
      branch: targetBranch,
      oldHash: neg.expectedOldHash,
      newHash: localTip,
      resumed: Boolean(neg.resumed),
      objectsTransferred: commitRes.objectsTransferred,
      reusedObjects: neg.existingCount,
      bytesTransferred: commitRes.bytesTransferred,
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    if (error.code === 'TRANSFER_CANCELLED' && neg?.sessionId) {
      await apiJson(`${remote.apiRepoBase}/sync/abort`, {
        method: 'POST',
        token,
        maxRetries: 0,
        body: { sessionId: neg.sessionId }
      }).catch(() => {});
      await clearPendingPushSession(forgeDir, stateKey);
    } else if (error.code === 'SESSION_EXPIRED' || error.code === 'SESSION_ABORTED') {
      await clearPendingPushSession(forgeDir, stateKey);
    }
    throw error;
  }
}

/**
 * Fetch from `remoteName` and merge `<remote>/<branch>` into the active branch.
 */
export async function pullRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  branchName = null,
  { token, onProgress, signal, maxRetries } = {}
) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const targetBranch = branchName || head.branch;
  if (!targetBranch) {
    throw new BranchForgeError('Specify a branch to pull when HEAD is detached.', {
      code: 'BRANCH_REQUIRED'
    });
  }

  const fetchRes = await fetchRemote(startDir, remoteName, { token, onProgress, signal, maxRetries });
  const trackingRef = `${REFS_DIR}/${REMOTES_DIR}/${remoteName}/${targetBranch}`;
  const remoteTip = await readRef(forgeDir, trackingRef);

  if (!remoteTip) {
    throw new BranchForgeError(`Remote branch "${remoteName}/${targetBranch}" not found.`, {
      code: 'REMOTE_BRANCH_NOT_FOUND'
    });
  }

  // If local branch is unborn, initialize it to remoteTip and check it out
  if (!head.hash) {
    await writeRef(forgeDir, `${REFS_DIR}/${HEADS_DIR}/${targetBranch}`, remoteTip);
    await writeSymbolicHead(forgeDir, `${REFS_DIR}/${HEADS_DIR}/${targetBranch}`);
    const co = await checkoutTarget(repoRoot, targetBranch, { force: true });
    return { fetch: fetchRes, merge: { status: 'fast-forward', ...co } };
  }

  const mergeRes = await mergeBranch(repoRoot, trackingRef);
  return { fetch: fetchRes, merge: mergeRes };
}

/**
 * Clone a remote BranchForge repository into `targetDir`.
 * Cleans up partial clone directories if transfer fails prior to completion.
 */
export async function cloneRemote(
  remoteUrl,
  targetDir = null,
  { token: explicitToken, onProgress, signal, maxRetries = 2 } = {}
) {
  const parsed = parseRemoteUrl(remoteUrl);
  const destDir = path.resolve(targetDir || parsed.repo);
  let destExistedBefore = false;

  try {
    const entries = await fs.readdir(destDir);
    destExistedBefore = true;
    if (entries.length > 0) {
      throw new BranchForgeError(`Destination directory "${destDir}" already exists and is not empty.`, {
        code: 'DESTINATION_NOT_EMPTY'
      });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const token = await resolveToken(parsed.origin, explicitToken);
  const refsPayload = await apiJson(`${parsed.apiRepoBase}/sync/refs`, {
    token,
    signal,
    maxRetries
  });
  const defaultBranch = refsPayload.defaultBranch || 'main';

  await initRepository(destDir, { defaultBranch });
  try {
    await addRemote(destDir, 'origin', parsed.url);
    const fetchRes = await fetchRemote(destDir, 'origin', {
      token,
      onProgress,
      signal,
      maxRetries
    });

    const defaultTrackingRef = `${REFS_DIR}/${REMOTES_DIR}/origin/${defaultBranch}`;
    const { forgeDir } = await openRepository(destDir);
    const defaultHash = await readRef(forgeDir, defaultTrackingRef);

    if (defaultHash) {
      await writeRef(forgeDir, `${REFS_DIR}/${HEADS_DIR}/${defaultBranch}`, defaultHash);
      await writeSymbolicHead(forgeDir, `${REFS_DIR}/${HEADS_DIR}/${defaultBranch}`);
      await checkoutTarget(destDir, defaultBranch, { force: true });
    }

    return {
      repoRoot: destDir,
      url: parsed.url,
      defaultBranch,
      checkedOutHash: defaultHash,
      fetch: fetchRes
    };
  } catch (error) {
    if (!destExistedBefore) {
      await fs.rm(destDir, { recursive: true, force: true }).catch(() => {});
    }
    throw error;
  }
}
