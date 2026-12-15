import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addRemote,
  checkoutTarget,
  cloneRemote,
  createCommit,
  fetchRemote,
  initRepository,
  loginRemote,
  openRepository,
  pullRemote,
  pushRemote,
  removeRemote,
  stagePaths,
  verifyRepository
} from '@branchforge/core';
import { encodeTransferObject } from '@branchforge/sync-protocol';
import { createApp } from '../../apps/api/src/app.js';
import { createMemoryStore } from '../../apps/api/src/services/dataStore.js';
import { ServerRepoStorage } from '../../apps/api/src/storage/repoObjectStore.js';

describe('Phase 18 Concurrent Operations & Sync Reliability', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;
  let sharedStore;
  let sharedStorage;
  let prevCredsEnv;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p18-'));
    prevCredsEnv = process.env.FORGE_CREDENTIALS_PATH;
    process.env.FORGE_CREDENTIALS_PATH = path.join(tempDir, 'creds.json');

    sharedStore = createMemoryStore();
    sharedStorage = new ServerRepoStorage(path.join(tempDir, 'srv-storage'), {
      maxObjectBytes: 4096,
      maxRepoBytes: 32768
    });

    ({ app } = createApp({
      store: sharedStore,
      storage: sharedStorage,
      config: { jwtAccessSecret: 'p18-acc', jwtRefreshSecret: 'p18-ref' },
      rateLimits: { authMax: 100, apiMax: 2000 }
    }));

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        originUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (prevCredsEnv === undefined) delete process.env.FORGE_CREDENTIALS_PATH;
    else process.env.FORGE_CREDENTIALS_PATH = prevCredsEnv;

    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function seedRepo(username = 'dev1', repoName = 'SyncLab') {
    const reg = await request(app).post('/api/auth/register').send({
      username,
      email: `${username}@example.com`,
      password: 'Password123!'
    });
    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${reg.body.accessToken}`)
      .send({ name: repoName, visibility: 'public' });
    return { user: reg.body.user, token: reg.body.accessToken, remoteUrl: `${originUrl}/${username}/${repoName}` };
  }

  it('handles concurrent pushes, non-fast-forward rejection with hints, and simultaneous branch transfers', async () => {
    const dev1 = await seedRepo('dev1', 'ConcurrentRepo');
    const dev2Reg = await request(app).post('/api/auth/register').send({
      username: 'dev2',
      email: 'dev2@example.com',
      password: 'Password123!'
    });
    await request(app)
      .put('/api/repos/dev1/ConcurrentRepo/members')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ username: 'dev2', role: 'maintainer' });

    const ws1 = path.join(tempDir, 'ws1');
    await initRepository(ws1);
    await fs.writeFile(path.join(ws1, 'shared.txt'), 'init\n');
    await stagePaths(ws1, ['.']);
    await createCommit(ws1, { message: 'Init' });
    await addRemote(ws1, 'origin', dev1.remoteUrl);
    await loginRemote({ originUrl, identifier: 'dev1', password: 'Password123!' });
    await pushRemote(ws1, 'origin', 'main');

    const ws2 = path.join(tempDir, 'ws2');
    await cloneRemote(dev1.remoteUrl, ws2, { token: dev2Reg.body.accessToken });

    // Both developers create independent commits on main concurrently
    await fs.writeFile(path.join(ws1, 'a.txt'), 'dev1\n');
    await stagePaths(ws1, ['.']);
    await createCommit(ws1, { message: 'Dev1 commit' });

    await fs.writeFile(path.join(ws2, 'b.txt'), 'dev2\n');
    await stagePaths(ws2, ['.']);
    await createCommit(ws2, { message: 'Dev2 commit' });

    const [p1, p2] = await Promise.allSettled([
      pushRemote(ws1, 'origin', 'main', { token: dev1.token }),
      pushRemote(ws2, 'origin', 'main', { token: dev2Reg.body.accessToken })
    ]);

    const succeeded = [p1, p2].filter((r) => r.status === 'fulfilled');
    const failed = [p1, p2].filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(['NON_FAST_FORWARD', 'CONCURRENT_REF_UPDATE']).toContain(failed[0].reason.code);
    expect(failed[0].reason.hint).toContain('forge pull');

    // Loser pulls & merges cleanly, then pushes without lost updates
    const loserDir = p1.status === 'rejected' ? ws1 : ws2;
    const loserToken = p1.status === 'rejected' ? dev1.token : dev2Reg.body.accessToken;
    await pullRemote(loserDir, 'origin', 'main', { token: loserToken });
    const finalPush = await pushRemote(loserDir, 'origin', 'main', { token: loserToken });
    expect(finalPush.newHash).toHaveLength(64);

    // Simultaneous pushes on separate branches both succeed cleanly
    await checkoutTarget(ws1, 'feat-a', { create: true });
    await fs.writeFile(path.join(ws1, 'fa.txt'), 'fa\n');
    await stagePaths(ws1, ['.']);
    await createCommit(ws1, { message: 'feat-a' });

    await checkoutTarget(ws2, 'feat-b', { create: true });
    await fs.writeFile(path.join(ws2, 'fb.txt'), 'fb\n');
    await stagePaths(ws2, ['.']);
    await createCommit(ws2, { message: 'feat-b' });

    const [b1, b2] = await Promise.all([
      pushRemote(ws1, 'origin', 'feat-a', { token: dev1.token }),
      pushRemote(ws2, 'origin', 'feat-b', { token: dev2Reg.body.accessToken })
    ]);
    expect(b1.branch).toBe('feat-a');
    expect(b2.branch).toBe('feat-b');
  });

  it('validates resumable push across server restart, duplicate uploads, expired sessions, cancellation, corrupt objects, and limits', async () => {
    const dev1 = await seedRepo('dev1', 'ResilienceRepo');
    const ws = path.join(tempDir, 'ws-res');
    await initRepository(ws);
    await fs.writeFile(path.join(ws, 'file1.txt'), 'hello-1\n');
    await fs.writeFile(path.join(ws, 'file2.txt'), 'hello-2\n');
    await stagePaths(ws, ['.']);
    const c1 = await createCommit(ws, { message: 'First' });
    await addRemote(ws, 'origin', dev1.remoteUrl);

    const { forgeDir, objectStore } = await openRepository(ws);
    const allHashes = await objectStore.listHashes();

    // 1. Interrupted push + duplicate batch upload + application restart resume
    const neg = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/negotiate')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/main',
        newHash: c1.hash,
        candidateHashes: allHashes
      });
    expect(neg.status).toBe(200);
    const sessionId = neg.body.sessionId;

    const firstHalf = [await encodeTransferObject(objectStore, neg.body.missingHashes[0])];
    const up1 = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/objects/batch')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ sessionId, objects: firstHalf });
    expect(up1.status).toBe(200);
    expect(up1.body.receivedCount).toBe(1);

    // Duplicate upload of same batch is idempotent
    const upDup = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/objects/batch')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ sessionId, objects: firstHalf });
    expect(upDup.status).toBe(200);
    expect(upDup.body.receivedCount).toBe(0);

    // Save pending session as if client interrupted before restart, and restart Express app on same store/storage
    await fs.writeFile(
      path.join(forgeDir, 'sync-state.json'),
      JSON.stringify({ [`${dev1.remoteUrl.replace('/dev1/ResilienceRepo', '')}/api/repos/dev1/ResilienceRepo::refs/heads/main::${c1.hash}`]: { sessionId } }),
      'utf8'
    );
    await new Promise((resolve) => server.close(resolve));

    const restarted = createApp({
      store: sharedStore,
      storage: sharedStorage,
      config: { jwtAccessSecret: 'p18-acc', jwtRefreshSecret: 'p18-ref' },
      rateLimits: { authMax: 100, apiMax: 2000 }
    });
    app = restarted.app;
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        originUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    // Update remote url to restarted port and resume push
    const newRemoteUrl = `${originUrl}/dev1/ResilienceRepo`;
    await removeRemote(ws, 'origin');
    await addRemote(ws, 'origin', newRemoteUrl);
    await fs.writeFile(
      path.join(forgeDir, 'sync-state.json'),
      JSON.stringify({ [`${originUrl}/api/repos/dev1/ResilienceRepo::refs/heads/main::${c1.hash}`]: { sessionId } }),
      'utf8'
    );
    const resumedPush = await pushRemote(ws, 'origin', 'main', { token: dev1.token });
    expect(resumedPush.resumed).toBe(true);
    expect(resumedPush.newHash).toBe(c1.hash);

    // 2. Expired session rejection
    const expNeg = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/negotiate')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/exp',
        newHash: c1.hash,
        candidateHashes: []
      });
    await sharedStore.updateTransferSession(expNeg.body.sessionId, {
      expiresAt: new Date(Date.now() - 1000)
    });
    const expRes = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/push/commit')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({
        sessionId: expNeg.body.sessionId,
        ref: 'refs/heads/exp',
        expectedOldHash: null,
        newHash: c1.hash
      });
    expect(expRes.status).toBe(410);
    expect(expRes.body.code).toBe('SESSION_EXPIRED');

    // 3. Corrupt object rejection
    const corruptNeg = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/negotiate')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/corrupt',
        newHash: c1.hash,
        candidateHashes: []
      });
    const corruptUp = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/objects/batch')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({
        sessionId: corruptNeg.body.sessionId,
        objects: [
          {
            hash: 'a'.repeat(64),
            type: 'blob',
            encoding: 'base64',
            data: Buffer.from('tampered').toString('base64')
          }
        ]
      });
    expect(corruptUp.status).toBe(400);

    // 4. Transfer cancellation via AbortController & /sync/abort
    await fs.writeFile(path.join(ws, 'file3.txt'), 'hello-3\n');
    await stagePaths(ws, ['.']);
    await createCommit(ws, { message: 'Cancel me' });
    const ac = new AbortController();
    ac.abort();
    await expect(
      pushRemote(ws, 'origin', 'main', { token: dev1.token, signal: ac.signal })
    ).rejects.toMatchObject({ code: 'TRANSFER_CANCELLED' });

    const abortNeg = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/negotiate')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ direction: 'push', ref: 'refs/heads/cancel', newHash: c1.hash, candidateHashes: [] });
    const abortRes = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/abort')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ sessionId: abortNeg.body.sessionId });
    expect(abortRes.status).toBe(200);
    const afterAbort = await request(app)
      .post('/api/repos/dev1/ResilienceRepo/sync/push/commit')
      .set('Authorization', `Bearer ${dev1.token}`)
      .send({ sessionId: abortNeg.body.sessionId, ref: 'refs/heads/cancel', expectedOldHash: null, newHash: c1.hash });
    expect(afterAbort.status).toBe(409);
    expect(afterAbort.body.code).toBe('SESSION_ABORTED');

    // 5. File size limit & storage quota exhaustion
    await fs.writeFile(path.join(ws, 'too-big.bin'), 'x'.repeat(6000));
    await stagePaths(ws, ['too-big.bin']);
    await createCommit(ws, { message: 'Oversized blob' });
    await expect(
      pushRemote(ws, 'origin', 'main', { token: dev1.token, maxRetries: 0 })
    ).rejects.toMatchObject({ code: 'OBJECT_TOO_LARGE' });

    // 6. Interrupted clone cleans up partial destination directory
    const cloneDest = path.join(tempDir, 'aborted-clone');
    const cloneAc = new AbortController();
    await expect(
      cloneRemote(newRemoteUrl, cloneDest, {
        token: dev1.token,
        onProgress: () => cloneAc.abort(),
        signal: cloneAc.signal,
        maxRetries: 0
      })
    ).rejects.toMatchObject({ code: 'TRANSFER_CANCELLED' });
    await expect(fs.access(cloneDest)).rejects.toThrow();

    // 7. Unreachable remote bounded retries fail cleanly with REMOTE_UNREACHABLE
    await new Promise((resolve) => server.close(resolve));
    await expect(
      fetchRemote(ws, 'origin', { token: dev1.token, maxRetries: 1 })
    ).rejects.toMatchObject({ code: 'REMOTE_UNREACHABLE' });
    expect((await verifyRepository(ws)).ok).toBe(true);
  });
});
