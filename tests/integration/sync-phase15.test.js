import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addRemote,
  buildTransferKey,
  cloneRemote,
  createCommit,
  fetchRemote,
  getTransferState,
  initRepository,
  loginRemote,
  openRepository,
  pushRemote,
  stagePaths,
  verifyRepository
} from '@branchforge/core';
import { createApp } from '../../apps/api/src/app.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_ENTRY = path.resolve(__dirname, '../../apps/cli/bin/forge.js');

async function runForge(args, cwd, env = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd,
      env: { ...process.env, ...env }
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout || '',
      stderr: error.stderr || ''
    };
  }
}

describe('Phase 15: large binary push, byte batching, 413 handling, resumable sync, and retries', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;
  let store;
  let storage;
  let credsFile;
  let prevCredsEnv;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p15-sync-'));
    credsFile = path.join(tempDir, 'credentials.json');
    prevCredsEnv = process.env.FORGE_CREDENTIALS_PATH;
    process.env.FORGE_CREDENTIALS_PATH = credsFile;

    const storageDir = path.join(tempDir, 'server-storage');
    ({ app, store, storage } = createApp({
      config: {
        storageRoot: storageDir,
        jwtAccessSecret: 'p15-acc',
        jwtRefreshSecret: 'p15-ref',
        maxObjectBytes: 10 * 1024 * 1024,
        maxRepoBytes: 250 * 1024 * 1024,
        chunkThresholdBytes: 512 * 1024,
        maxChunkBytes: 1024 * 1024
      },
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

    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function seedUserAndRepo(username, repoName) {
    const reg = await request(app).post('/api/auth/register').send({
      username,
      email: `${username}@example.com`,
      password: 'Password123!'
    });
    const repoRes = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${reg.body.accessToken}`)
      .send({ name: repoName, visibility: 'public' });
    return { user: reg.body.user, accessToken: reg.body.accessToken, repo: repoRes.body.repository };
  }

  it('pushes a 3 MiB incompressible binary file via CLI and clones it back intact', async () => {
    await seedUserAndRepo('mehak', 'LargeBinaries');
    const env = { FORGE_CREDENTIALS_PATH: credsFile };
    const remoteUrl = `${originUrl}/mehak/LargeBinaries`;

    const ws1 = path.join(tempDir, 'ws-large-1');
    await fs.mkdir(ws1, { recursive: true });
    expect((await runForge(['init'], ws1, env)).code).toBe(0);

    const payload3MiB = crypto.randomBytes(3 * 1024 * 1024);
    await fs.writeFile(path.join(ws1, 'model.bin'), payload3MiB);
    await fs.writeFile(path.join(ws1, 'README.md'), '# Binary Repo\n', 'utf8');
    expect((await runForge(['add', '.'], ws1, env)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Add 3 MiB binary'], ws1, env)).code).toBe(0);

    expect(
      (await runForge(['login', '--url', originUrl, '-u', 'mehak', '-p', 'Password123!'], ws1, env)).code
    ).toBe(0);
    expect((await runForge(['remote', 'add', 'origin', remoteUrl], ws1, env)).code).toBe(0);

    const pushRes = await runForge(['push', 'origin', 'main'], ws1, env);
    expect(pushRes.code).toBe(0);
    expect(pushRes.stdout).toContain('Pushed origin/main');
    expect(pushRes.stdout).toContain('MiB');

    // Clone into ws2 and verify exact binary equality + repo integrity
    const ws2Parent = path.join(tempDir, 'ws-large-2');
    await fs.mkdir(ws2Parent, { recursive: true });
    const cloneRes = await runForge(['clone', remoteUrl, 'cloned'], ws2Parent, env);
    expect(cloneRes.code).toBe(0);

    const clonedBytes = await fs.readFile(path.join(ws2Parent, 'cloned', 'model.bin'));
    expect(clonedBytes.equals(payload3MiB)).toBe(true);
    expect((await verifyRepository(path.join(ws2Parent, 'cloned'))).ok).toBe(true);
  });

  it('batches multiple files by byte budget and enforces 413 boundary limits cleanly', async () => {
    const tightDir = path.join(tempDir, 'tight-storage');
    const tight = createApp({
      config: {
        storageRoot: tightDir,
        jwtAccessSecret: 't-acc',
        jwtRefreshSecret: 't-ref',
        maxObjectBytes: 64 * 1024,
        maxRequestBytes: 120 * 1024,
        maxBatchBytes: 90 * 1024,
        chunkThresholdBytes: 256 * 1024
      },
      rateLimits: { authMax: 100, apiMax: 1000 }
    });

    let tightServer;
    let tightOrigin;
    await new Promise((resolve) => {
      tightServer = tight.app.listen(0, '127.0.0.1', () => {
        tightOrigin = `http://127.0.0.1:${tightServer.address().port}`;
        resolve();
      });
    });

    try {
      const reg = await request(tight.app).post('/api/auth/register').send({
        username: 'tester',
        email: 'tester@example.com',
        password: 'Password123!'
      });
      await request(tight.app)
        .post('/api/repos')
        .set('Authorization', `Bearer ${reg.body.accessToken}`)
        .send({ name: 'Bounded', visibility: 'public' });

      const remoteUrl = `${tightOrigin}/tester/Bounded`;
      const repoA = path.join(tempDir, 'tight-repo');
      await initRepository(repoA);
      // 4 files of 40 KiB each = 160 KiB raw (> 120 KiB request limit if sent in 1 batch)
      for (let i = 0; i < 4; i += 1) {
        await fs.writeFile(path.join(repoA, `chunk-${i}.bin`), crypto.randomBytes(40 * 1024));
      }
      await stagePaths(repoA, ['.']);
      await createCommit(repoA, { message: 'Multi-file batch' });
      await addRemote(repoA, 'origin', remoteUrl);

      let batchCalls = 0;
      const countingFetch = async (url, init) => {
        if (String(url).endsWith('/sync/objects/batch')) batchCalls += 1;
        return fetch(url, init);
      };

      const pushOk = await pushRemote(repoA, 'origin', 'main', {
        token: reg.body.accessToken,
        fetchImpl: countingFetch
      });
      expect(pushOk.objectsTransferred).toBe(6);
      // Byte-based batching splits 160 KiB raw (~213 KiB base64) across multiple batches
      expect(batchCalls).toBeGreaterThanOrEqual(2);

      // Oversized object (> 64 KiB) fails upfront with meaningful OBJECT_TOO_LARGE (413)
      await fs.writeFile(path.join(repoA, 'too-big.bin'), crypto.randomBytes(80 * 1024));
      await stagePaths(repoA, ['.']);
      await createCommit(repoA, { message: 'Oversized file' });
      await expect(
        pushRemote(repoA, 'origin', 'main', { token: reg.body.accessToken })
      ).rejects.toMatchObject({ code: 'OBJECT_TOO_LARGE', statusCode: 413 });

      // Direct Express JSON > maxRequestBytes returns HTTP 413 PAYLOAD_TOO_LARGE (not 500)
      const hugeJsonRes = await request(tight.app)
        .post('/api/repos/tester/Bounded/sync/objects/batch')
        .set('Authorization', `Bearer ${reg.body.accessToken}`)
        .send({ sessionId: 'x', objects: [{ pad: 'a'.repeat(150 * 1024) }] });
      expect(hugeJsonRes.status).toBe(413);
      expect(hugeJsonRes.body.code).toBe('PAYLOAD_TOO_LARGE');

      // Direct oversized chunk header returns HTTP 413 OBJECT_TOO_LARGE
      const hugeChunkRes = await request(tight.app)
        .put('/api/repos/tester/Bounded/sync/objects/chunk')
        .set('Authorization', `Bearer ${reg.body.accessToken}`)
        .set('Content-Type', 'application/octet-stream')
        .set('x-session-id', 'dummy')
        .set('x-object-hash', 'a'.repeat(64))
        .set('x-object-type', 'blob')
        .set('x-chunk-index', '0')
        .set('x-total-chunks', '1')
        .set('x-total-bytes', String(90 * 1024))
        .send(Buffer.from('abc'));
      expect(hugeChunkRes.status).toBe(413);
      expect(hugeChunkRes.body.code).toBe('OBJECT_TOO_LARGE');
    } finally {
      await new Promise((resolve) => tightServer.close(resolve));
    }
  });

  it('persists interrupted upload sessions, verifies server objects, resumes, expires stale sessions, and retries transient failures', async () => {
    const owner = await seedUserAndRepo('mehak', 'ResumableRepo');
    const remoteUrl = `${originUrl}/mehak/ResumableRepo`;
    const repoA = path.join(tempDir, 'resume-repo-a');
    await initRepository(repoA);

    // 2 small files + 1 large file (1.5 MiB -> 2 chunks at 1 MiB maxChunkBytes)
    await fs.writeFile(path.join(repoA, 'a.txt'), 'alpha\n', 'utf8');
    await fs.writeFile(path.join(repoA, 'b.txt'), 'beta\n', 'utf8');
    const largeBuf = crypto.randomBytes(1500 * 1024);
    await fs.writeFile(path.join(repoA, 'bundle.bin'), largeBuf);
    await stagePaths(repoA, ['.']);
    const c1 = await createCommit(repoA, { message: 'Resumable commit' });
    await addRemote(repoA, 'origin', remoteUrl);

    const { forgeDir } = await openRepository(repoA);
    const transferKey = buildTransferKey(
      'push',
      `${originUrl}/api/repos/mehak/ResumableRepo`,
      'refs/heads/main'
    );

    // 1. Interrupt push after first chunk of large file succeeds (simulate connection drop on chunk 1)
    let chunkAttempt = 0;
    const dropOnSecondChunkFetch = async (url, init) => {
      if (String(url).endsWith('/sync/objects/chunk')) {
        chunkAttempt += 1;
        if (chunkAttempt >= 2) {
          throw new TypeError('Simulated network disconnect');
        }
      }
      return fetch(url, init);
    };

    await expect(
      pushRemote(repoA, 'origin', 'main', {
        token: owner.accessToken,
        maxRetries: 0,
        fetchImpl: dropOnSecondChunkFetch
      })
    ).rejects.toMatchObject({ code: 'REMOTE_UNREACHABLE' });

    // Branch ref MUST NOT be updated on incomplete push
    const refsAfterDrop = await request(app).get('/api/repos/mehak/ResumableRepo/sync/refs');
    expect(refsAfterDrop.body.refs).toEqual([]);

    // Local transfer state is persisted with sessionId and uploaded small objects
    const savedState = await getTransferState(forgeDir, transferKey);
    expect(savedState).toBeTruthy();
    expect(savedState.sessionId).toBeTruthy();
    expect(savedState.newHash).toBe(c1.hash);
    expect(savedState.uploadedHashes.length).toBeGreaterThanOrEqual(4); // a.txt, b.txt, tree, commit

    // Direct commitPush on incomplete session MUST be rejected with 409 INCOMPLETE_TRANSFER
    const incompleteCommit = await request(app)
      .post('/api/repos/mehak/ResumableRepo/sync/push/commit')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        sessionId: savedState.sessionId,
        ref: 'refs/heads/main',
        expectedOldHash: null,
        newHash: c1.hash
      });
    expect(incompleteCommit.status).toBe(409);
    expect(incompleteCommit.body.code).toBe('INCOMPLETE_TRANSFER');

    // Simulate missing/corrupted previously uploaded object on server: remove 1 uploaded blob from server CAS
    const serverStore = storage.getObjectStore(owner.repo.id);
    const removedHash = savedState.uploadedHashes[0];
    await fs.rm(serverStore.getObjectPath(removedHash));

    // 2. Resume push with transient 503 retry — should reuse sessionId, re-upload only missing/corrupt object + remaining chunk
    let transientCount = 0;
    let batchRequestsOnResume = 0;
    let chunkRequestsOnResume = 0;
    const flakyResumeFetch = async (url, init) => {
      if (String(url).endsWith('/sync/objects/batch')) {
        batchRequestsOnResume += 1;
        if (transientCount === 0) {
          transientCount += 1;
          return new Response(JSON.stringify({ ok: false, message: 'Service temporarily unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      }
      if (String(url).endsWith('/sync/objects/chunk')) {
        chunkRequestsOnResume += 1;
      }
      return fetch(url, init);
    };

    const resumedPush = await pushRemote(repoA, 'origin', 'main', {
      token: owner.accessToken,
      maxRetries: 2,
      retryDelayMs: 5,
      fetchImpl: flakyResumeFetch
    });
    expect(resumedPush.resumed).toBe(true);
    expect(resumedPush.sessionId).toBe(savedState.sessionId);
    expect(resumedPush.newHash).toBe(c1.hash);
    expect(batchRequestsOnResume).toBe(2); // 1 transient 503 + 1 retry for the single deleted server object
    expect(chunkRequestsOnResume).toBe(2); // only remaining chunk(s) uploaded (not all from scratch)

    // Transfer state cleared after successful commit
    expect(await getTransferState(forgeDir, transferKey)).toBeNull();

    // 3. Expired abandoned session test
    const negExp = await request(app)
      .post('/api/repos/mehak/ResumableRepo/sync/negotiate')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/dev',
        newHash: c1.hash,
        candidateHashes: [c1.hash]
      });
    await store.updateTransferSession(negExp.body.sessionId, {
      expiresAt: new Date(Date.now() - 10_000)
    });
    const expUpload = await request(app)
      .post('/api/repos/mehak/ResumableRepo/sync/objects/batch')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ sessionId: negExp.body.sessionId, objects: [] });
    expect(expUpload.status).toBe(410);
    expect(expUpload.body.code).toBe('SESSION_EXPIRED');

    // 4. Interrupted download (fetch/clone) resume test
    const repoB = path.join(tempDir, 'resume-repo-b');
    await initRepository(repoB);
    await addRemote(repoB, 'origin', remoteUrl);

    let streamDownloads = 0;
    const dropDownloadFetch = async (url, init) => {
      if (String(url).includes('/sync/objects/') && String(url).endsWith('/stream')) {
        streamDownloads += 1;
        throw new TypeError('Download interrupted');
      }
      return fetch(url, init);
    };

    await expect(
      fetchRemote(repoB, 'origin', {
        token: owner.accessToken,
        maxRetries: 0,
        fetchImpl: dropDownloadFetch
      })
    ).rejects.toMatchObject({ code: 'REMOTE_UNREACHABLE' });
    expect(streamDownloads).toBe(1);

    // Resuming fetch skips the 4 objects already saved to repoB's CAS and only fetches the remaining large blob
    const resumeFetch = await fetchRemote(repoB, 'origin', {
      token: owner.accessToken,
      maxRetries: 1,
      retryDelayMs: 5
    });
    expect(resumeFetch.resumed).toBe(true);
    expect(resumeFetch.objectsFetched).toBe(1);

    // Resuming clone into the partially-cloned directory succeeds cleanly
    const partialCloneDir = path.join(tempDir, 'partial-clone');
    await expect(
      cloneRemote(remoteUrl, partialCloneDir, {
        token: owner.accessToken,
        maxRetries: 0,
        fetchImpl: dropDownloadFetch
      })
    ).rejects.toMatchObject({ code: 'REMOTE_UNREACHABLE' });

    const resumedClone = await cloneRemote(remoteUrl, partialCloneDir, {
      token: owner.accessToken
    });
    expect(resumedClone.fetch.resumed).toBe(true);
    expect((await fs.readFile(path.join(partialCloneDir, 'bundle.bin'))).equals(largeBuf)).toBe(true);
  });
});
