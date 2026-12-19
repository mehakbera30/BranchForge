import { Readable } from 'node:stream';
import {
  collectReachableObjects,
  decodeAndVerifyTransferObject,
  encodeTransferObject,
  estimateTransferPayloadBytes,
  isFastForwardUpdate,
  verifyObjectClosure
} from '@branchforge/sync-protocol';
import { VALID_OBJECT_TYPES } from '@branchforge/shared';
import { canPerformAction } from '../services/permissions.js';
import { ValidationError } from '../middleware/validate.js';

async function findMissing(store, hashes) {
  if (typeof store.missingHashes === 'function') return store.missingHashes(hashes);
  const missing = [];
  for (const hash of hashes) {
    if (!(await store.exists(hash))) missing.push(hash);
  }
  return missing;
}

function extractBranchName(refName) {
  return refName.startsWith('refs/heads/') ? refName.slice('refs/heads/'.length) : null;
}

function assertRefPushPermission(repo, repoRole, refName, force) {
  const branchName = extractBranchName(refName);
  const isProtected = branchName && (repo.protectedBranches || []).includes(branchName);

  if (isProtected) {
    if (!canPerformAction(repoRole, 'push_protected', { archived: repo.archived })) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_BRANCH',
        message: `Branch "${branchName}" is protected and requires maintainer or higher role.`
      };
    }
    if (force) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_BRANCH_FORCE_DENIED',
        message: `Force-pushing to protected branch "${branchName}" is forbidden.`
      };
    }
  }
  return { ok: true };
}

function isSessionExpired(session) {
  return Boolean(session?.expiresAt && new Date(session.expiresAt).getTime() <= Date.now());
}

export function createSyncController(store, storage, config = {}) {
  const transferLimits = {
    maxObjectBytes: storage.maxObjectBytes,
    maxRepoBytes: storage.maxRepoBytes,
    maxBatchBytes: config.maxBatchBytes || 4 * 1024 * 1024,
    chunkThresholdBytes: config.chunkThresholdBytes || 1024 * 1024,
    maxChunkBytes: config.maxChunkBytes || 2 * 1024 * 1024,
    maxRequestBytes: config.maxRequestBytes || 16 * 1024 * 1024
  };

  async function assertActiveSession(repoId, userId, sessionId) {
    const session = await store.findTransferSession(sessionId);
    if (!session || session.repositoryId !== repoId || session.userId !== userId) {
      return {
        ok: false,
        status: 404,
        code: 'SESSION_NOT_FOUND',
        message: 'Transfer session not found.'
      };
    }
    if (session.status === 'expired' || isSessionExpired(session)) {
      if (session.status !== 'expired') {
        await store.updateTransferSession(session.id, { status: 'expired' });
      }
      await storage.cleanupSessionTemp(repoId, session.id);
      return {
        ok: false,
        status: 410,
        code: 'SESSION_EXPIRED',
        message: 'Transfer session has expired. Start a new push to continue.'
      };
    }
    if (session.status !== 'open' && session.status !== 'uploading') {
      return {
        ok: false,
        status: 409,
        code: 'SESSION_CLOSED',
        message: `Transfer session is ${session.status}.`
      };
    }
    return { ok: true, session };
  }

  return {
    async listRefs(req, res, next) {
      try {
        const refs = await store.listRepoReferences(req.repo.id);
        res.json({
          ok: true,
          defaultBranch: req.repo.defaultBranch,
          protectedBranches: req.repo.protectedBranches || ['main'],
          refs: refs.map((r) => ({ name: r.name, hash: r.targetHash, updatedAt: r.updatedAt }))
        });
      } catch (error) {
        next(error);
      }
    },

    async negotiate(req, res, next) {
      try {
        const direction = req.body?.direction;
        if (direction !== 'push' && direction !== 'fetch' && direction !== 'clone') {
          throw new ValidationError('direction must be "push", "fetch", or "clone".');
        }

        if (typeof store.expireStaleTransferSessions === 'function') {
          await store.expireStaleTransferSessions();
        }

        const serverStore = storage.getObjectStore(req.repo.id);
        await storage.initRepoStorage(req.repo.id);

        if (direction === 'push') {
          const refName = String(req.body?.ref || '');
          const newHash = String(req.body?.newHash || '');
          const force = Boolean(req.body?.force);
          const candidateHashes = Array.isArray(req.body?.candidateHashes)
            ? req.body.candidateHashes
            : [];
          const resumeSessionId = req.body?.resumeSessionId || null;

          if (!refName || !/^[a-f0-9]{64}$/.test(newHash)) {
            throw new ValidationError('Push negotiation requires valid ref and 64-char newHash.');
          }

          const perm = assertRefPushPermission(req.repo, req.repoRole, refName, force);
          if (!perm.ok) {
            res.status(perm.status).json({ ok: false, code: perm.code, message: perm.message });
            return;
          }

          const currentRef = await store.getRepoReference(req.repo.id, refName);
          const expectedOldHash = currentRef ? currentRef.targetHash : null;

          // Resume open TransferSession if valid, unexpired, and matching target ref/hash
          if (resumeSessionId) {
            const existing = await store.findTransferSession(resumeSessionId);
            const matchesTarget =
              existing?.refUpdates?.[0]?.ref === refName &&
              existing?.refUpdates?.[0]?.newHash === newHash;

            if (existing && isSessionExpired(existing)) {
              await store.updateTransferSession(existing.id, { status: 'expired' });
              await storage.cleanupSessionTemp(req.repo.id, existing.id);
            } else if (
              existing &&
              existing.repositoryId === req.repo.id &&
              existing.userId === req.auth.user.id &&
              existing.direction === 'push' &&
              matchesTarget &&
              (existing.status === 'open' || existing.status === 'uploading')
            ) {
              // Verify previously uploaded objects exist and pass integrity verification
              const verifiedReceived = [];
              for (const h of existing.receivedHashes) {
                try {
                  if (await serverStore.exists(h)) {
                    await serverStore.readObject(h);
                    verifiedReceived.push(h);
                  }
                } catch {
                  // Exclude corrupt/unreadable object so client re-uploads it
                }
              }

              const nextExpiry = new Date(Date.now() + 60 * 60 * 1000);
              await store.updateTransferSession(existing.id, {
                receivedHashes: verifiedReceived,
                expiresAt: nextExpiry
              });

              const receivedSet = new Set(verifiedReceived);
              const remaining = existing.missingHashes.filter((h) => !receivedSet.has(h));
              const chunkProgress = {};
              for (const hash of remaining) {
                const parts = await storage.listChunkParts(req.repo.id, existing.id, hash);
                if (parts.length > 0) {
                  chunkProgress[hash] = parts;
                }
              }

              res.json({
                ok: true,
                resumed: true,
                sessionId: existing.id,
                expectedOldHash,
                missingHashes: remaining,
                verifiedHashes: verifiedReceived,
                chunkProgress,
                bytesTransferred: existing.bytesTransferred || 0,
                expiresAt: nextExpiry.toISOString(),
                existingCount: candidateHashes.length - remaining.length,
                limits: transferLimits
              });
              return;
            }
          }

          const missingHashes = await findMissing(serverStore,
            candidateHashes.filter(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))
          );

          const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
          const session = await store.createTransferSession({
            repositoryId: req.repo.id,
            userId: req.auth.user.id,
            direction: 'push',
            status: 'open',
            refUpdates: [{ ref: refName, oldHash: expectedOldHash, newHash }],
            missingHashes,
            receivedHashes: [],
            bytesTransferred: 0,
            expiresAt
          });

          res.json({
            ok: true,
            resumed: false,
            sessionId: session.id,
            expectedOldHash,
            missingHashes,
            verifiedHashes: [],
            chunkProgress: {},
            bytesTransferred: 0,
            expiresAt: expiresAt.toISOString(),
            existingCount: candidateHashes.length - missingHashes.length,
            limits: transferLimits
          });
          return;
        }

        // Fetch / clone negotiation
        const wantHashes = Array.isArray(req.body?.wantHashes) ? req.body.wantHashes : [];
        const haveHashes = Array.isArray(req.body?.haveHashes) ? req.body.haveHashes : [];
        const missingHashes = await collectReachableObjects(serverStore, wantHashes, haveHashes);

        res.json({
          ok: true,
          missingHashes,
          totalObjects: missingHashes.length,
          limits: transferLimits
        });
      } catch (error) {
        next(error);
      }
    },

    async uploadBatch(req, res, next) {
      try {
        const sessionId = String(req.body?.sessionId || '');
        const objects = Array.isArray(req.body?.objects) ? req.body.objects : [];

        const check = await assertActiveSession(req.repo.id, req.auth.user.id, sessionId);
        if (!check.ok) {
          res.status(check.status).json({ ok: false, code: check.code, message: check.message });
          return;
        }
        const session = check.session;

        const serverStore = storage.getObjectStore(req.repo.id);
        const receivedSet = new Set(session.receivedHashes);
        let batchBytes = 0;
        let receivedCount = 0;

        for (const item of objects) {
          const contentBuf = decodeAndVerifyTransferObject(serverStore, item);
          const stored = await storage.putObject(req.repo.id, item.type, contentBuf);
          if (!receivedSet.has(stored.hash)) {
            receivedSet.add(stored.hash);
            receivedCount += 1;
          }
          batchBytes += contentBuf.length;
        }

        const totalBytes = (session.bytesTransferred || 0) + batchBytes;
        await store.updateTransferSession(session.id, {
          status: 'uploading',
          receivedHashes: [...receivedSet],
          bytesTransferred: totalBytes
        });

        res.json({
          ok: true,
          receivedCount,
          totalReceived: receivedSet.size,
          bytesTransferred: totalBytes
        });
      } catch (error) {
        next(error);
      }
    },

    async uploadChunk(req, res, next) {
      try {
        const sessionId = String(req.headers['x-session-id'] || '');
        const hash = String(req.headers['x-object-hash'] || '').toLowerCase();
        const type = String(req.headers['x-object-type'] || '');
        const chunkIndex = Number.parseInt(String(req.headers['x-chunk-index'] || ''), 10);
        const totalChunks = Number.parseInt(String(req.headers['x-total-chunks'] || ''), 10);
        const totalBytesHeader = req.headers['x-total-bytes'];
        const expectedTotalBytes =
          totalBytesHeader !== undefined ? Number.parseInt(String(totalBytesHeader), 10) : undefined;

        if (!sessionId || !/^[a-f0-9]{64}$/.test(hash) || !VALID_OBJECT_TYPES.has(type)) {
          throw new ValidationError(
            'Chunk upload requires valid x-session-id, 64-char x-object-hash, and x-object-type headers.'
          );
        }
        if (!Number.isInteger(totalChunks) || totalChunks < 1 || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
          throw new ValidationError('Invalid x-chunk-index or x-total-chunks header.');
        }
        if (expectedTotalBytes !== undefined && expectedTotalBytes > storage.maxObjectBytes) {
          res.status(413).json({
            ok: false,
            code: 'OBJECT_TOO_LARGE',
            message: `Object size (${expectedTotalBytes} bytes) exceeds maximum allowed object size (${storage.maxObjectBytes} bytes).`,
            hint: `Keep individual files below ${storage.maxObjectBytes} bytes.`
          });
          return;
        }

        const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : null;
        if (!chunkBuffer) {
          throw new ValidationError('Chunk upload body must be binary application/octet-stream.');
        }

        const check = await assertActiveSession(req.repo.id, req.auth.user.id, sessionId);
        if (!check.ok) {
          res.status(check.status).json({ ok: false, code: check.code, message: check.message });
          return;
        }
        const session = check.session;

        await storage.writeChunkPart(req.repo.id, session.id, hash, chunkIndex, chunkBuffer);
        const presentParts = await storage.listChunkParts(req.repo.id, session.id, hash);

        if (presentParts.length === totalChunks) {
          const stored = await storage.assembleChunkedObject(
            req.repo.id,
            session.id,
            hash,
            type,
            totalChunks,
            expectedTotalBytes
          );
          const receivedSet = new Set(session.receivedHashes);
          const isNew = !receivedSet.has(stored.hash);
          receivedSet.add(stored.hash);
          const totalBytes = (session.bytesTransferred || 0) + stored.byteLength;

          await store.updateTransferSession(session.id, {
            status: 'uploading',
            receivedHashes: [...receivedSet],
            bytesTransferred: totalBytes
          });

          res.json({
            ok: true,
            complete: true,
            hash: stored.hash,
            receivedCount: isNew ? 1 : 0,
            totalReceived: receivedSet.size,
            bytesTransferred: totalBytes
          });
          return;
        }

        if (session.status === 'open') {
          await store.updateTransferSession(session.id, { status: 'uploading' });
        }

        res.json({
          ok: true,
          complete: false,
          chunkIndex,
          totalChunks,
          bytesReceived: chunkBuffer.length
        });
      } catch (error) {
        next(error);
      }
    },

    async commitPush(req, res, next) {
      const startedAt = Date.now();
      try {
        const sessionId = String(req.body?.sessionId || '');
        const refName = String(req.body?.ref || '');
        const expectedOldHash = req.body?.expectedOldHash || null;
        const newHash = String(req.body?.newHash || '');
        const force = Boolean(req.body?.force);

        const check = await assertActiveSession(req.repo.id, req.auth.user.id, sessionId);
        if (!check.ok) {
          res.status(check.status).json({ ok: false, code: check.code, message: check.message });
          return;
        }
        const session = check.session;

        const targetRefUpdate = session.refUpdates?.[0];
        if (targetRefUpdate && (targetRefUpdate.ref !== refName || targetRefUpdate.newHash !== newHash)) {
          res.status(400).json({
            ok: false,
            code: 'SESSION_REF_MISMATCH',
            message: 'Commit target ref/hash does not match negotiated transfer session.'
          });
          return;
        }

        const perm = assertRefPushPermission(req.repo, req.repoRole, refName, force);
        if (!perm.ok) {
          res.status(perm.status).json({ ok: false, code: perm.code, message: perm.message });
          return;
        }

        const serverStore = storage.getObjectStore(req.repo.id);
        const [requiredHash] = await findMissing(serverStore, session.missingHashes || []);
        if (requiredHash) {
          res.status(409).json({
            ok: false,
            code: 'INCOMPLETE_TRANSFER',
            message: `Cannot commit push: required object ${requiredHash.slice(0, 7)} has not been uploaded.`,
            missingHash: requiredHash
          });
          return;
        }

        // Verify full reachability & cryptographic integrity of proposed tip
        const verifyStart = Date.now();
        await serverStore.prefetchForPush?.(req.repo);
        await verifyObjectClosure(serverStore, newHash);
        const verifyMs = Date.now() - verifyStart;

        // Enforce fast-forward unless force is explicitly permitted
        const currentRef = await store.getRepoReference(req.repo.id, refName);
        const currentTip = currentRef ? currentRef.targetHash : null;

        if (!force && currentTip) {
          const ff = await isFastForwardUpdate(serverStore, currentTip, newHash);
          if (!ff) {
            res.status(409).json({
              ok: false,
              code: 'NON_FAST_FORWARD',
              message: `Rejected non-fast-forward update on "${refName}". Fetch and merge remote changes first.`,
              currentTip
            });
            return;
          }
        }

        // Atomic Compare-And-Swap on the reference
        const cas = await store.compareAndSwapReference(
          req.repo.id,
          refName,
          expectedOldHash,
          newHash,
          req.auth.user.id
        );

        if (!cas.ok) {
          res.status(409).json({
            ok: false,
            code: 'CONCURRENT_REF_UPDATE',
            message: `Reference "${refName}" was updated concurrently (expected ${expectedOldHash?.slice(0, 7) || 'null'}, actual ${cas.currentHash?.slice(0, 7) || 'null'}).`,
            actualHash: cas.currentHash
          });
          return;
        }

        await store.updateTransferSession(session.id, { status: 'committed' });
        await storage.cleanupSessionTemp(req.repo.id, session.id);
        const usage = await storage.measureRepoUsage(req.repo.id);
        await store.updateRepository(req.repo.id, {
          objectCount: usage.objectCount,
          storageBytes: usage.storageBytes
        });

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'sync.push',
          metadata: { ref: refName, oldHash: expectedOldHash, newHash }
        });

        res.setHeader?.('Server-Timing',
          'verify;dur=' + verifyMs + ', commitHandler;dur=' + (Date.now() - startedAt));
        res.json({
          ok: true,
          ref: refName,
          oldHash: expectedOldHash,
          newHash,
          objectsTransferred: session.receivedHashes.length,
          bytesTransferred: session.bytesTransferred,
          durationMs: Date.now() - startedAt
        });
      } catch (error) {
        next(error);
      }
    },

    async fetchObjects(req, res, next) {
      try {
        const hashes = Array.isArray(req.body?.hashes) ? req.body.hashes : [];
        if (hashes.length > 200) {
          throw new ValidationError('Maximum 200 object hashes per fetch batch.');
        }

        const supportsStreaming = Boolean(req.body?.supportsStreaming);
        const responseBudget = Math.min(
          transferLimits.maxBatchBytes,
          Math.floor(transferLimits.maxRequestBytes * 0.75)
        );
        const serverStore = storage.getObjectStore(req.repo.id);
        const objects = [];
        const streamHashes = [];
        const deferredHashes = [];
        let bytesTransferred = 0;
        let estimatedJsonBytes = 64;

        for (const hash of hashes) {
          const obj = await serverStore.readObject(hash);
          const payloadEstimate = estimateTransferPayloadBytes(obj.byteLength);

          if (supportsStreaming && obj.byteLength > transferLimits.chunkThresholdBytes) {
            streamHashes.push({ hash: obj.hash, type: obj.type, byteLength: obj.byteLength });
            continue;
          }

          if (objects.length > 0 && estimatedJsonBytes + payloadEstimate > responseBudget) {
            deferredHashes.push(obj.hash);
            continue;
          }

          const encoded = {
            hash: obj.hash,
            type: obj.type,
            byteLength: obj.byteLength,
            contentBase64: obj.contentBuffer.toString('base64')
          };
          bytesTransferred += encoded.byteLength;
          estimatedJsonBytes += payloadEstimate;
          objects.push(encoded);
        }

        res.json({ ok: true, objects, streamHashes, deferredHashes, bytesTransferred });
      } catch (error) {
        next(error);
      }
    },

    async streamObject(req, res, next) {
      try {
        const hash = String(req.params.hash || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(hash)) {
          throw new ValidationError('Valid 64-character object hash is required.');
        }

        const serverStore = storage.getObjectStore(req.repo.id);
        const obj = await serverStore.readObject(hash);

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(obj.contentBuffer.length));
        res.setHeader('X-Object-Hash', obj.hash);
        res.setHeader('X-Object-Type', obj.type);
        res.setHeader('X-Object-Bytes', String(obj.byteLength));

        const chunkSize = 256 * 1024;
        async function* generateChunks() {
          for (let offset = 0; offset < obj.contentBuffer.length; offset += chunkSize) {
            yield obj.contentBuffer.subarray(offset, offset + chunkSize);
          }
        }
        Readable.from(generateChunks()).pipe(res);
      } catch (error) {
        next(error);
      }
    }
  };
}
