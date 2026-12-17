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
  DEFAULT_CHUNK_THRESHOLD_BYTES,
  DEFAULT_MAX_BATCH_PAYLOAD_BYTES,
  DEFAULT_MAX_OBJECT_BYTES,
  DEFAULT_STREAM_CHUNK_BYTES,
  DEFAULT_TRANSFER_BATCH_SIZE,
  batchObjectsBySize,
  chunkItems,
  collectReachableObjects,
  decodeAndVerifyTransferObject,
  encodeTransferObject,
  formatTransferBytes,
  parseRemoteUrl,
  verifyObjectClosure
} from '@branchforge/sync-protocol';
import { checkoutTarget } from '../branches/checkout.js';
import { mergeBranch } from '../branches/merge.js';
import { listRefs, readHead, readRef, writeRef, writeSymbolicHead } from '../refs/head.js';
import { initRepository } from '../repository/init.js';
import { openRepository } from '../repository/locator.js';
import { addRemote, getRemote } from './config.js';
import { getCredential, removeCredential, saveCredential } from './credentials.js';
import {
  buildTransferKey,
  clearTransferState,
  getTransferState,
  saveTransferState
} from './transferState.js';

const RETRYABLE_CODES = new Set([
  'REMOTE_UNREACHABLE',
  'RATE_LIMITED',
  'HTTP_408',
  'HTTP_429',
  'HTTP_502',
  'HTTP_503',
  'HTTP_504'
]);

const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504]);

function isRetryableError(error) {
  if (!error) return false;
  if (error.statusCode && RETRYABLE_STATUSES.has(error.statusCode)) return true;
  if (error.code && RETRYABLE_CODES.has(error.code)) return true;
  return false;
}

async function withRetry(fn, { maxRetries = 3, baseDelayMs = 150, maxDelayMs = 2000 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= maxRetries || !isRetryableError(error)) {
        throw error;
      }
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function buildHttpError(status, data) {
  const code =
    data?.code ||
    (status === 413 ? 'PAYLOAD_TOO_LARGE' : `HTTP_${status}`);
  let hint = data?.hint || '';
  if (!hint) {
    if (status === 401) {
      hint = 'Run "forge login" to authenticate your CLI session.';
    } else if (status === 413) {
      hint = 'Reduce batch size or ensure individual files do not exceed the server object size limit.';
    }
  }

  return new BranchForgeError(
    data?.message || `Remote request failed with HTTP ${status}`,
    {
      code,
      statusCode: status,
      hint
    }
  );
}

async function apiJson(
  url,
  { method = 'GET', token = null, body = null, fetchImpl = fetch } = {}
) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (error) {
    throw new BranchForgeError(`Unable to reach remote server at ${url}: ${error.message}`, {
      code: 'REMOTE_UNREACHABLE',
      hint: 'Verify the BranchForge server is running and the remote URL is correct.'
    });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw buildHttpError(response.status, data);
  }

  return data;
}

async function apiBinaryUpload(
  url,
  { token = null, headers: extraHeaders = {}, bodyBuffer, fetchImpl = fetch }
) {
  const headers = {
    'Content-Type': 'application/octet-stream',
    ...extraHeaders
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'PUT',
      headers,
      body: bodyBuffer
    });
  } catch (error) {
    throw new BranchForgeError(`Unable to reach remote server at ${url}: ${error.message}`, {
      code: 'REMOTE_UNREACHABLE',
      hint: 'Verify the BranchForge server is running and retry to resume the transfer.'
    });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw buildHttpError(response.status, data);
  }

  return data;
}

async function apiBinaryDownload(url, { token = null, fetchImpl = fetch } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers });
  } catch (error) {
    throw new BranchForgeError(`Unable to reach remote server at ${url}: ${error.message}`, {
      code: 'REMOTE_UNREACHABLE',
      hint: 'Verify the BranchForge server is running and retry to resume the transfer.'
    });
  }

  if (!response.ok) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    throw buildHttpError(response.status, data);
  }

  const arrayBuffer = await response.arrayBuffer();
  return {
    hash: response.headers.get('x-object-hash'),
    type: response.headers.get('x-object-type'),
    buffer: Buffer.from(arrayBuffer)
  };
}

/**
 * Authenticate CLI credentials against a BranchForge server and save the PAT.
 */
export async function loginRemote({
  originUrl = 'http://localhost:4000',
  identifier,
  password,
  token,
  tokenName = 'BranchForge CLI',
  fetchImpl = fetch
}) {
  const origin = new URL(originUrl).origin;

  if (token) {
    const me = await apiJson(`${origin}/api/auth/me`, { token, fetchImpl });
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
    body: { identifier, password, tokenName },
    fetchImpl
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
export async function logoutRemote({ originUrl = 'http://localhost:4000', fetchImpl = fetch } = {}) {
  const origin = new URL(originUrl).origin;
  const removed = await removeCredential(origin);

  if (removed?.token && removed?.tokenId) {
    await apiJson(`${origin}/api/auth/tokens/${removed.tokenId}`, {
      method: 'DELETE',
      token: removed.token,
      fetchImpl
    }).catch(() => {});
  }

  return { origin, loggedOut: Boolean(removed), username: removed?.username || null };
}

async function resolveToken(origin, explicitToken) {
  if (explicitToken) return explicitToken;
  const cred = await getCredential(origin);
  return cred?.token || null;
}

async function hasVerifiedLocalObject(objectStore, hash) {
  try {
    if (!(await objectStore.exists(hash))) return false;
    await objectStore.readObject(hash);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch remote refs and incremental missing objects from `remoteName`.
 * Resumes interrupted downloads by skipping already-verified local CAS objects
 * and retries transient network errors.
 */
export async function fetchRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  {
    token: explicitToken,
    onProgress,
    maxRetries = 3,
    retryDelayMs = 150,
    fetchImpl = fetch
  } = {}
) {
  const startedAt = Date.now();
  const { forgeDir, objectStore } = await openRepository(startDir);
  const remote = await getRemote(startDir, remoteName);
  const token = await resolveToken(remote.origin, explicitToken);
  const retryOpts = { maxRetries, baseDelayMs: retryDelayMs };

  const refsPayload = await withRetry(
    () => apiJson(`${remote.apiRepoBase}/sync/refs`, { token, fetchImpl }),
    retryOpts
  );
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
  let resumed = false;

  if (wantHashes.length > 0) {
    const neg = await withRetry(
      () =>
        apiJson(`${remote.apiRepoBase}/sync/negotiate`, {
          method: 'POST',
          token,
          body: { direction: 'fetch', wantHashes, haveHashes },
          fetchImpl
        }),
      retryOpts
    );

    const allMissing = neg.missingHashes || [];
    const remainingMissing = [];
    for (const hash of allMissing) {
      if (await hasVerifiedLocalObject(objectStore, hash)) {
        resumed = true;
      } else {
        remainingMissing.push(hash);
      }
    }

    const totalMissing = allMissing.length;
    const skippedCount = totalMissing - remainingMissing.length;
    const queue = [...remainingMissing];

    while (queue.length > 0) {
      const batch = queue.splice(0, 50);
      const batchRes = await withRetry(
        () =>
          apiJson(`${remote.apiRepoBase}/sync/objects/fetch`, {
            method: 'POST',
            token,
            body: { hashes: batch, supportsStreaming: true },
            fetchImpl
          }),
        retryOpts
      );

      for (const item of batchRes.objects || []) {
        const contentBuf = decodeAndVerifyTransferObject(objectStore, item);
        await objectStore.writeObject(item.type, contentBuf);
        objectsFetched += 1;
        bytesTransferred += contentBuf.length;
      }

      for (const streamItem of batchRes.streamHashes || []) {
        const downloaded = await withRetry(
          () =>
            apiBinaryDownload(`${remote.apiRepoBase}/sync/objects/${streamItem.hash}/stream`, {
              token,
              fetchImpl
            }),
          retryOpts
        );
        const objType = downloaded.type || streamItem.type;
        const computed = objectStore.hashObject(objType, downloaded.buffer);
        if (computed !== streamItem.hash) {
          throw new BranchForgeError(
            `Streamed object integrity check failed for ${streamItem.hash}: computed ${computed}.`,
            { code: 'CORRUPT_TRANSFER_OBJECT' }
          );
        }
        await objectStore.writeObject(objType, downloaded.buffer);
        objectsFetched += 1;
        bytesTransferred += downloaded.buffer.length;
      }

      if (Array.isArray(batchRes.deferredHashes) && batchRes.deferredHashes.length > 0) {
        queue.unshift(...batchRes.deferredHashes);
      }

      if (onProgress) {
        const doneCount = skippedCount + objectsFetched;
        const percent = totalMissing === 0 ? 100 : Math.min(100, Math.round((doneCount / totalMissing) * 100));
        onProgress({
          phase: 'fetch',
          transferred: doneCount,
          total: totalMissing,
          bytes: bytesTransferred,
          percent,
          resumed
        });
      }
    }

    for (const tipHash of wantHashes) {
      await verifyObjectClosure(objectStore, tipHash);
    }
  }

  const refsUpdated = [];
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

  return {
    remote: remoteName,
    url: remote.url,
    defaultBranch: refsPayload.defaultBranch,
    refsUpdated,
    objectsFetched,
    bytesTransferred,
    resumed,
    durationMs: Date.now() - startedAt
  };
}

/**
 * Push a local branch to `remoteName` using incremental negotiation,
 * byte-bounded batches, chunked large-object streaming, automatic session resume,
 * transient network retries, and atomic CAS reference updates.
 */
export async function pushRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  branchName = null,
  {
    force = false,
    token: explicitToken,
    onProgress,
    maxRetries = 3,
    retryDelayMs = 150,
    fetchImpl = fetch
  } = {}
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

  const retryOpts = { maxRetries, baseDelayMs: retryDelayMs };
  const transferKey = buildTransferKey('push', remote.apiRepoBase, localRef);
  const savedTransfer = await getTransferState(forgeDir, transferKey);
  const resumeSessionId =
    savedTransfer && savedTransfer.newHash === localTip ? savedTransfer.sessionId : null;

  const refsPayload = await withRetry(
    () => apiJson(`${remote.apiRepoBase}/sync/refs`, { token, fetchImpl }),
    retryOpts
  );
  const remoteHaveHashes = (refsPayload.refs || []).map((r) => r.hash);
  const candidateHashes = await collectReachableObjects(objectStore, [localTip], remoteHaveHashes);

  const neg = await withRetry(
    () =>
      apiJson(`${remote.apiRepoBase}/sync/negotiate`, {
        method: 'POST',
        token,
        body: {
          direction: 'push',
          ref: localRef,
          newHash: localTip,
          force: Boolean(force),
          candidateHashes,
          ...(resumeSessionId ? { resumeSessionId } : {})
        },
        fetchImpl
      }),
    retryOpts
  );

  const limits = neg.limits || {};
  const maxObjectBytes = limits.maxObjectBytes || DEFAULT_MAX_OBJECT_BYTES;
  const maxRequestBytes = limits.maxRequestBytes || 16 * 1024 * 1024;
  const maxBatchPayloadBytes = Math.min(
    limits.maxBatchBytes || DEFAULT_MAX_BATCH_PAYLOAD_BYTES,
    Math.floor(maxRequestBytes * 0.75)
  );
  const chunkThresholdBytes = limits.chunkThresholdBytes || DEFAULT_CHUNK_THRESHOLD_BYTES;
  const chunkSize = Math.min(DEFAULT_STREAM_CHUNK_BYTES, limits.maxChunkBytes || DEFAULT_STREAM_CHUNK_BYTES);

  const missing = neg.missingHashes || [];
  const uploadedSet = new Set(neg.verifiedHashes || []);
  let transferredCount = uploadedSet.size;
  let transferredBytes = neg.bytesTransferred || 0;
  const totalObjects = missing.length + uploadedSet.size;

  // Read sizes & validate maxObjectBytes upfront before transferring
  const objectEntries = [];
  let remainingBytes = 0;
  for (const hash of missing) {
    const obj = await objectStore.readObject(hash);
    if (obj.byteLength > maxObjectBytes) {
      throw new BranchForgeError(
        `Object ${hash.slice(0, 7)} (${formatTransferBytes(obj.byteLength)}) exceeds the server object size limit of ${formatTransferBytes(maxObjectBytes)}.`,
        {
          code: 'OBJECT_TOO_LARGE',
          statusCode: 413,
          hint: `Keep individual files under ${formatTransferBytes(maxObjectBytes)} before committing.`
        }
      );
    }
    remainingBytes += obj.byteLength;
    objectEntries.push(obj);
  }
  const totalBytes = transferredBytes + remainingBytes;

  await saveTransferState(forgeDir, transferKey, {
    version: 1,
    direction: 'push',
    remote: remoteName,
    remoteUrl: remote.url,
    ref: localRef,
    newHash: localTip,
    expectedOldHash: neg.expectedOldHash,
    sessionId: neg.sessionId,
    missingHashes: missing,
    uploadedHashes: [...uploadedSet],
    bytesTransferred: transferredBytes,
    expiresAt: neg.expiresAt || new Date(Date.now() + 60 * 60 * 1000).toISOString()
  });

  const emitProgress = (currentHash = null) => {
    if (!onProgress) return;
    const percent =
      totalBytes > 0
        ? Math.min(100, Math.round((transferredBytes / totalBytes) * 100))
        : totalObjects > 0
          ? Math.min(100, Math.round((transferredCount / totalObjects) * 100))
          : 100;
    onProgress({
      phase: 'push',
      transferred: transferredCount,
      total: totalObjects,
      bytes: transferredBytes,
      totalBytes,
      percent,
      currentHash,
      resumed: Boolean(neg.resumed)
    });
  };

  if (neg.resumed && uploadedSet.size > 0) {
    emitProgress();
  }

  const standardObjects = [];
  const largeObjects = [];
  for (const obj of objectEntries) {
    if (obj.byteLength > chunkThresholdBytes) {
      largeObjects.push(obj);
    } else {
      standardObjects.push(obj);
    }
  }

  const sendBatchWithSplit = async (batch) => {
    const encoded = batch.map((obj) => ({
      hash: obj.hash,
      type: obj.type,
      byteLength: obj.byteLength,
      contentBase64: obj.contentBuffer.toString('base64')
    }));
    const batchRawBytes = batch.reduce((sum, obj) => sum + obj.byteLength, 0);

    try {
      await withRetry(
        () =>
          apiJson(`${remote.apiRepoBase}/sync/objects/batch`, {
            method: 'POST',
            token,
            body: { sessionId: neg.sessionId, objects: encoded },
            fetchImpl
          }),
        retryOpts
      );
      for (const obj of batch) {
        if (!uploadedSet.has(obj.hash)) {
          uploadedSet.add(obj.hash);
          transferredCount += 1;
        }
      }
      transferredBytes += batchRawBytes;
      await saveTransferState(forgeDir, transferKey, {
        version: 1,
        direction: 'push',
        remote: remoteName,
        remoteUrl: remote.url,
        ref: localRef,
        newHash: localTip,
        expectedOldHash: neg.expectedOldHash,
        sessionId: neg.sessionId,
        missingHashes: missing.filter((h) => !uploadedSet.has(h)),
        uploadedHashes: [...uploadedSet],
        bytesTransferred: transferredBytes,
        expiresAt: neg.expiresAt
      });
      emitProgress();
    } catch (error) {
      if (error?.statusCode === 413 && batch.length > 1) {
        const mid = Math.ceil(batch.length / 2);
        await sendBatchWithSplit(batch.slice(0, mid));
        await sendBatchWithSplit(batch.slice(mid));
        return;
      }
      throw error;
    }
  };

  // Upload standard objects in byte-bounded batches
  const batches = batchObjectsBySize(standardObjects, {
    maxItems: DEFAULT_TRANSFER_BATCH_SIZE,
    maxPayloadBytes: maxBatchPayloadBytes,
    getByteLength: (obj) => obj.byteLength
  });

  for (const batch of batches) {
    await sendBatchWithSplit(batch);
  }

  // Stream large objects in raw binary chunks (no base64 overhead)
  for (const obj of largeObjects) {
    const totalChunks = Math.max(1, Math.ceil(obj.contentBuffer.length / chunkSize));
    const alreadyPresent = new Set(neg.chunkProgress?.[obj.hash] || []);

    for (let idx = 0; idx < totalChunks; idx += 1) {
      const start = idx * chunkSize;
      const end = Math.min(obj.contentBuffer.length, start + chunkSize);
      const chunkBuf = obj.contentBuffer.subarray(start, end);

      if (alreadyPresent.has(idx)) {
        transferredBytes += chunkBuf.length;
        emitProgress(obj.hash);
        continue;
      }

      const chunkRes = await withRetry(
        () =>
          apiBinaryUpload(`${remote.apiRepoBase}/sync/objects/chunk`, {
            token,
            headers: {
              'x-session-id': neg.sessionId,
              'x-object-hash': obj.hash,
              'x-object-type': obj.type,
              'x-chunk-index': String(idx),
              'x-total-chunks': String(totalChunks),
              'x-total-bytes': String(obj.contentBuffer.length)
            },
            bodyBuffer: chunkBuf,
            fetchImpl
          }),
        retryOpts
      );

      transferredBytes += chunkBuf.length;
      if (chunkRes.complete && !uploadedSet.has(obj.hash)) {
        uploadedSet.add(obj.hash);
        transferredCount += 1;
        await saveTransferState(forgeDir, transferKey, {
          version: 1,
          direction: 'push',
          remote: remoteName,
          remoteUrl: remote.url,
          ref: localRef,
          newHash: localTip,
          expectedOldHash: neg.expectedOldHash,
          sessionId: neg.sessionId,
          missingHashes: missing.filter((h) => !uploadedSet.has(h)),
          uploadedHashes: [...uploadedSet],
          bytesTransferred: transferredBytes,
          expiresAt: neg.expiresAt
        });
      }
      emitProgress(obj.hash);
    }
  }

  const commitRes = await withRetry(
    () =>
      apiJson(`${remote.apiRepoBase}/sync/push/commit`, {
        method: 'POST',
        token,
        body: {
          sessionId: neg.sessionId,
          ref: localRef,
          expectedOldHash: neg.expectedOldHash,
          newHash: localTip,
          force: Boolean(force)
        },
        fetchImpl
      }),
    retryOpts
  );

  await clearTransferState(forgeDir, transferKey);
  await writeRef(forgeDir, `${REFS_DIR}/${REMOTES_DIR}/${remoteName}/${targetBranch}`, localTip);

  return {
    remote: remoteName,
    branch: targetBranch,
    oldHash: neg.expectedOldHash,
    newHash: localTip,
    objectsTransferred: commitRes.objectsTransferred,
    reusedObjects: neg.existingCount,
    bytesTransferred: commitRes.bytesTransferred,
    resumed: Boolean(neg.resumed),
    sessionId: neg.sessionId,
    durationMs: Date.now() - startedAt
  };
}

/**
 * Fetch from `remoteName` and merge `<remote>/<branch>` into the active branch.
 */
export async function pullRemote(
  startDir = process.cwd(),
  remoteName = 'origin',
  branchName = null,
  { token, onProgress, maxRetries, retryDelayMs, fetchImpl = fetch } = {}
) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const head = await readHead(forgeDir);
  const targetBranch = branchName || head.branch;
  if (!targetBranch) {
    throw new BranchForgeError('Specify a branch to pull when HEAD is detached.', {
      code: 'BRANCH_REQUIRED'
    });
  }

  const fetchRes = await fetchRemote(startDir, remoteName, {
    token,
    onProgress,
    maxRetries,
    retryDelayMs,
    fetchImpl
  });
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
 * Supports resuming an interrupted clone into the same directory when
 * the remote URL matches and no local branch commits exist yet.
 */
export async function cloneRemote(
  remoteUrl,
  targetDir = null,
  { token: explicitToken, onProgress, maxRetries, retryDelayMs, fetchImpl = fetch } = {}
) {
  const parsed = parseRemoteUrl(remoteUrl);
  const destDir = path.resolve(targetDir || parsed.repo);

  let resumingPartialClone = false;
  try {
    const entries = await fs.readdir(destDir);
    if (entries.length > 0) {
      let canResume = false;
      try {
        const existingRemote = await getRemote(destDir, 'origin');
        const { forgeDir } = await openRepository(destDir);
        const head = await readHead(forgeDir);
        if (existingRemote.url === parsed.url && !head.hash) {
          canResume = true;
        }
      } catch {
        canResume = false;
      }

      if (!canResume) {
        throw new BranchForgeError(`Destination directory "${destDir}" already exists and is not empty.`, {
          code: 'DESTINATION_NOT_EMPTY'
        });
      }
      resumingPartialClone = true;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const token = await resolveToken(parsed.origin, explicitToken);
  const refsPayload = await withRetry(
    () => apiJson(`${parsed.apiRepoBase}/sync/refs`, { token, fetchImpl }),
    { maxRetries, baseDelayMs: retryDelayMs }
  );
  const defaultBranch = refsPayload.defaultBranch || 'main';

  if (!resumingPartialClone) {
    await initRepository(destDir, { defaultBranch });
    await addRemote(destDir, 'origin', parsed.url);
  }

  const fetchRes = await fetchRemote(destDir, 'origin', {
    token,
    onProgress,
    maxRetries,
    retryDelayMs,
    fetchImpl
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
}
