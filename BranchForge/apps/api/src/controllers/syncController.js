import {
  collectReachableObjects,
  decodeAndVerifyTransferObject,
  encodeTransferObject,
  isFastForwardUpdate,
  verifyObjectClosure
} from '@branchforge/sync-protocol';
import { canPerformAction } from '../services/permissions.js';
import { ValidationError } from '../middleware/validate.js';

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

export function createSyncController(store, storage) {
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

          if (req.body.expectedRemoteTip !== undefined && req.body.expectedRemoteTip !== expectedOldHash) {
            return res.status(409).json({ ok: false, code: 'CONCURRENT_REF_UPDATE',
              message: 'Remote branch changed during negotiation. Fetch and integrate the latest commits before retrying.' });
          }

          // Resume open TransferSession if requested and owned by same user & repo
          if (resumeSessionId) {
            const existing = await store.findTransferSession(resumeSessionId);
            if (existing && existing.expiresAt && new Date(existing.expiresAt) <= new Date()) {
              await store.updateTransferSession(existing.id, { status: 'expired' });
              res.status(410).json({
                ok: false,
                code: 'SESSION_EXPIRED',
                message: 'Transfer session has expired. Start a fresh push negotiation.'
              });
              return;
            }
            if (
              existing &&
              existing.repositoryId === req.repo.id &&
              existing.userId === req.auth.user.id &&
              existing.refUpdates?.some(update => update.ref === refName &&
                update.oldHash === expectedOldHash && update.newHash === newHash) &&
              (existing.status === 'open' || existing.status === 'uploading')
            ) {
              const receivedSet = new Set(existing.receivedHashes);
              const remaining = existing.missingHashes.filter((h) => !receivedSet.has(h));
              res.json({
                ok: true,
                resumed: true,
                sessionId: existing.id,
                expectedOldHash,
                missingHashes: remaining,
                existingCount: candidateHashes.length - remaining.length
              });
              return;
            }
          }

          const missingHashes = [];
          for (const hash of candidateHashes) {
            if (/^[a-f0-9]{64}$/.test(hash) && !(await serverStore.exists(hash))) {
              missingHashes.push(hash);
            }
          }

          const session = await store.createTransferSession({
            repositoryId: req.repo.id,
            userId: req.auth.user.id,
            direction: 'push',
            status: 'open',
            refUpdates: [{ ref: refName, oldHash: expectedOldHash, newHash }],
            missingHashes,
            receivedHashes: [],
            bytesTransferred: 0,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000)
          });

          res.json({
            ok: true,
            resumed: false,
            sessionId: session.id,
            expectedOldHash,
            missingHashes,
            existingCount: candidateHashes.length - missingHashes.length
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
          totalObjects: missingHashes.length
        });
      } catch (error) {
        next(error);
      }
    },

    async uploadBatch(req, res, next) {
      try {
        const sessionId = String(req.body?.sessionId || '');
        const objects = Array.isArray(req.body?.objects) ? req.body.objects : [];

        const session = await store.findTransferSession(sessionId);
        if (
          !session ||
          session.repositoryId !== req.repo.id ||
          session.userId !== req.auth.user.id
        ) {
          res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', message: 'Transfer session not found.' });
          return;
        }
        if (session.expiresAt && new Date(session.expiresAt) <= new Date()) {
          await store.updateTransferSession(session.id, { status: 'expired' });
          res.status(410).json({
            ok: false,
            code: 'SESSION_EXPIRED',
            message: 'Transfer session has expired. Start a new sync operation.'
          });
          return;
        }
        if (session.status !== 'open' && session.status !== 'uploading') {
          res.status(409).json({
            ok: false,
            code: session.status === 'aborted' ? 'SESSION_ABORTED' : 'SESSION_CLOSED',
            message: `Transfer session is ${session.status}.`
          });
          return;
        }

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

    async commitPush(req, res, next) {
      const startedAt = Date.now();
      try {
        const sessionId = String(req.body?.sessionId || '');
        const refName = String(req.body?.ref || '');
        const expectedOldHash = req.body?.expectedOldHash || null;
        const newHash = String(req.body?.newHash || '');
        const force = Boolean(req.body?.force);

        const session = await store.findTransferSession(sessionId);
        if (
          !session ||
          session.repositoryId !== req.repo.id ||
          session.userId !== req.auth.user.id
        ) {
          res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', message: 'Transfer session not found.' });
          return;
        }
        if (session.expiresAt && new Date(session.expiresAt) <= new Date()) {
          await store.updateTransferSession(session.id, { status: 'expired' });
          res.status(410).json({
            ok: false,
            code: 'SESSION_EXPIRED',
            message: 'Transfer session has expired. Re-run push to start a new session.'
          });
          return;
        }
        if (session.status !== 'open' && session.status !== 'uploading') {
          res.status(409).json({
            ok: false,
            code: session.status === 'aborted' ? 'SESSION_ABORTED' : 'SESSION_CLOSED',
            message: `Transfer session is ${session.status}.`
          });
          return;
        }

        const perm = assertRefPushPermission(req.repo, req.repoRole, refName, force);
        if (!perm.ok) {
          res.status(perm.status).json({ ok: false, code: perm.code, message: perm.message });
          return;
        }

        const serverStore = storage.getObjectStore(req.repo.id);
        // Verify full reachability & cryptographic integrity of proposed tip
        await verifyObjectClosure(serverStore, newHash);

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
              hint: `Run "forge pull origin ${extractBranchName(refName) || refName}" to integrate remote commits before pushing.`,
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
            hint: `Run "forge pull origin ${extractBranchName(refName) || refName}" and push again.`,
            actualHash: cas.currentHash
          });
          return;
        }

        await store.updateTransferSession(session.id, { status: 'committed' });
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

        const serverStore = storage.getObjectStore(req.repo.id);
        const objects = [];
        let bytesTransferred = 0;

        for (const hash of hashes) {
          const encoded = await encodeTransferObject(serverStore, hash);
          bytesTransferred += encoded.byteLength;
          objects.push(encoded);
        }

        res.json({ ok: true, objects, bytesTransferred });
      } catch (error) {
        next(error);
      }
    },

    async abortSession(req, res, next) {
      try {
        const sessionId = String(req.body?.sessionId || req.params?.sessionId || '');
        const session = await store.findTransferSession(sessionId);
        if (
          !session ||
          session.repositoryId !== req.repo.id ||
          session.userId !== req.auth.user.id
        ) {
          res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', message: 'Transfer session not found.' });
          return;
        }
        if (session.status === 'committed') {
          res.status(409).json({
            ok: false,
            code: 'SESSION_ALREADY_COMMITTED',
            message: 'Cannot abort a transfer session that has already committed.'
          });
          return;
        }
        const updated = await store.updateTransferSession(session.id, { status: 'aborted' });
        res.json({ ok: true, session: updated });
      } catch (error) {
        next(error);
      }
    }
  };
}
