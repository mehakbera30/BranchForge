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
  checkoutTarget,
  cloneRemote,
  createCommit,
  initRepository,
  loginRemote,
  logoutRemote,
  pullRemote,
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

describe('Phase 7 end-to-end remote sync: login, remote, push, fetch, pull, clone', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;
  let credsFile;
  let prevCredsEnv;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p7-'));
    credsFile = path.join(tempDir, 'credentials.json');
    prevCredsEnv = process.env.FORGE_CREDENTIALS_PATH;
    process.env.FORGE_CREDENTIALS_PATH = credsFile;

    const storageDir = path.join(tempDir, 'server-storage');
    ({ app } = createApp({
      config: { storageRoot: storageDir, jwtAccessSecret: 'p7-acc', jwtRefreshSecret: 'p7-ref' },
      rateLimits: { authMax: 100, apiMax: 1000 }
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

  it('pushes incrementally, clones cleanly, pulls updates, and enforces protected/non-FF rules', async () => {
    const owner = await seedUserAndRepo('mehak', 'FlowStudio');
    const collab = await request(app).post('/api/auth/register').send({
      username: 'alice',
      email: 'alice@example.com',
      password: 'Password123!'
    });
    await request(app)
      .put('/api/repos/mehak/FlowStudio/members')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ username: 'alice', role: 'contributor' });

    const remoteUrl = `${originUrl}/mehak/FlowStudio`;
    const repoA = path.join(tempDir, 'repo-a');
    await initRepository(repoA);
    await fs.writeFile(path.join(repoA, 'README.md'), '# FlowStudio\n', 'utf8');
    await fs.writeFile(path.join(repoA, 'index.js'), 'export const v = 1;\n', 'utf8');
    await stagePaths(repoA, ['.']);
    const c1 = await createCommit(repoA, { message: 'Initial commit' });

    await loginRemote({ originUrl, identifier: 'mehak', password: 'Password123!' });
    await addRemote(repoA, 'origin', remoteUrl);

    const push1 = await pushRemote(repoA, 'origin', 'main');
    expect(push1.oldHash).toBeNull();
    expect(push1.newHash).toBe(c1.hash);
    expect(push1.objectsTransferred).toBe(4); // 2 blobs + 1 tree + 1 commit

    // Clone into repoB
    const repoB = path.join(tempDir, 'repo-b');
    const cloned = await cloneRemote(remoteUrl, repoB);
    expect(cloned.checkedOutHash).toBe(c1.hash);
    expect(await fs.readFile(path.join(repoB, 'README.md'), 'utf8')).toBe('# FlowStudio\n');
    expect((await verifyRepository(repoB)).ok).toBe(true);

    // Incremental push from repoA (only 1 new file added, existing blobs reused)
    await fs.writeFile(path.join(repoA, 'extra.js'), 'export const e = 2;\n', 'utf8');
    await stagePaths(repoA, ['.']);
    const c2 = await createCommit(repoA, { message: 'Add extra.js' });
    expect(c2.author).toBe("mehak");

    const push2 = await pushRemote(repoA, 'origin', 'main');
    expect(push2.oldHash).toBe(c1.hash);
    expect(push2.newHash).toBe(c2.hash);
    expect(push2.objectsTransferred).toBe(3); // 1 new blob + 1 new tree + 1 new commit

    // RepoB pulls incremental update
    const pullRes = await pullRemote(repoB, 'origin', 'main');
    expect(pullRes.fetch.objectsFetched).toBe(3);
    expect(pullRes.merge.status).toBe('fast-forward');
    expect(await fs.readFile(path.join(repoB, 'extra.js'), 'utf8')).toBe('export const e = 2;\n');

    // Diverged unprotected branch: non-fast-forward rejected
    await checkoutTarget(repoA, 'dev', { create: true });
    await fs.writeFile(path.join(repoA, 'dev.txt'), 'from A\n', 'utf8');
    await stagePaths(repoA, ['.']);
    await createCommit(repoA, { message: 'Dev from A' });
    await pushRemote(repoA, 'origin', 'dev');

    await checkoutTarget(repoB, 'dev', { create: true });
    await fs.writeFile(path.join(repoB, 'dev.txt'), 'from B\n', 'utf8');
    await stagePaths(repoB, ['.']);
    await createCommit(repoB, { message: 'Diverged dev from B' });

    await expect(pushRemote(repoB, 'origin', 'dev')).rejects.toMatchObject({
      code: 'NON_FAST_FORWARD'
    });

    // Contributor alice cannot push to protected 'main'
    const aliceToken = (
      await request(app)
        .post('/api/auth/cli/login')
        .send({ identifier: 'alice', password: 'Password123!' })
    ).body.token;
    await expect(
      pushRemote(repoB, 'origin', 'main', { token: aliceToken })
    ).rejects.toMatchObject({ code: 'PROTECTED_BRANCH' });

    // Resumable transfer session & concurrent ref update check
    const negRes = await request(app)
      .post('/api/repos/mehak/FlowStudio/sync/negotiate')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/dev',
        newHash: c2.hash,
        candidateHashes: [c1.hash, c2.hash]
      });
    expect(negRes.status).toBe(200);
    const resumed = await request(app)
      .post('/api/repos/mehak/FlowStudio/sync/negotiate')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        direction: 'push',
        ref: 'refs/heads/dev',
        newHash: c2.hash,
        candidateHashes: [c1.hash, c2.hash],
        resumeSessionId: negRes.body.sessionId
      });
    expect(resumed.body.resumed).toBe(true);

    const staleCas = await request(app)
      .post('/api/repos/mehak/FlowStudio/sync/push/commit')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        sessionId: negRes.body.sessionId,
        ref: 'refs/heads/dev',
        expectedOldHash: '0'.repeat(64),
        newHash: c2.hash,
        force: true
      });
    expect(staleCas.status).toBe(409);
    expect(staleCas.body.code).toBe('CONCURRENT_REF_UPDATE');
  });

  it('executes CLI login, remote, push, clone, fetch, pull, and logout commands', async () => {
    await seedUserAndRepo('mehak', 'CliSyncDemo');
    const env = { FORGE_CREDENTIALS_PATH: credsFile };
    const remoteUrl = `${originUrl}/mehak/CliSyncDemo`;

    const ws1 = path.join(tempDir, 'cli-ws1');
    await fs.mkdir(ws1, { recursive: true });
    expect((await runForge(['init'], ws1, env)).code).toBe(0);
    await fs.writeFile(path.join(ws1, 'hello.txt'), 'cli sync\n', 'utf8');
    expect((await runForge(['add', '.'], ws1, env)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'CLI initial'], ws1, env)).code).toBe(0);

    const loginRes = await runForge(
      ['login', '--url', originUrl, '-u', 'mehak', '-p', 'Password123!'],
      ws1,
      env
    );
    expect(loginRes.code).toBe(0);
    expect(loginRes.stdout).toContain('Logged in');

    expect((await runForge(['remote', 'add', 'origin', remoteUrl], ws1, env)).code).toBe(0);
    const remoteList = await runForge(['remote', '-v'], ws1, env);
    expect(remoteList.stdout).toContain('origin');

    const pushRes = await runForge(['push', 'origin', 'main'], ws1, env);
    expect(pushRes.code).toBe(0);
    expect(pushRes.stdout).toContain('Pushed origin/main');

    const ws2Parent = path.join(tempDir, 'cli-ws2');
    await fs.mkdir(ws2Parent, { recursive: true });
    const cloneRes = await runForge(['clone', remoteUrl, 'cloned-repo'], ws2Parent, env);
    expect(cloneRes.code).toBe(0);
    expect(
      await fs.readFile(path.join(ws2Parent, 'cloned-repo', 'hello.txt'), 'utf8')
    ).toBe('cli sync\n');

    expect((await runForge(['fetch', 'origin'], path.join(ws2Parent, 'cloned-repo'), env)).code).toBe(0);
    expect((await runForge(['pull', 'origin', 'main'], path.join(ws2Parent, 'cloned-repo'), env)).code).toBe(0);

    const logoutRes = await runForge(['logout', '--url', originUrl], ws1, env);
    expect(logoutRes.code).toBe(0);
    expect(logoutRes.stdout).toContain('Logged out');
  });
});
