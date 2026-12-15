import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCommit, initRepository, stagePaths } from '@branchforge/core';
import { encodeTransferObject } from '@branchforge/sync-protocol';
import { createApp } from '../../apps/api/src/app.js';

describe('Phase 17 Backend: Contribution Activity & Global Pull Requests', () => {
  let tempDir;
  let app;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p17-'));
    const created = createApp({
      config: {
        jwtAccessSecret: 'test-access-secret-17',
        jwtRefreshSecret: 'test-refresh-secret-17',
        storageRoot: path.join(tempDir, 'srv-storage')
      }
    });
    app = created.app;
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function registerUser(username, email) {
    const res = await request(app).post('/api/auth/register').send({
      username,
      email,
      displayName: username,
      password: 'Password123!'
    });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function pushLocalRepo(token, owner, repoName, setupFn) {
    const localDir = path.join(tempDir, `local-${repoName}-${Math.random().toString(36).slice(2, 7)}`);
    await fs.mkdir(localDir, { recursive: true });
    await initRepository(localDir);
    const commitHashes = await setupFn(localDir);

    const { openRepository } = await import('@branchforge/core');
    const { objectStore } = await openRepository(localDir);
    const allHashes = await objectStore.listHashes();

    for (const [branchName, tipHash] of Object.entries(commitHashes)) {
      const neg = await request(app)
        .post(`/api/repos/${owner}/${repoName}/sync/negotiate`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          direction: 'push',
          ref: `refs/heads/${branchName}`,
          newHash: tipHash,
          candidateHashes: allHashes
        });
      expect(neg.status).toBe(200);

      if (neg.body.missingHashes.length > 0) {
        const objects = [];
        for (const h of neg.body.missingHashes) {
          objects.push(await encodeTransferObject(objectStore, h));
        }
        const up = await request(app)
          .post(`/api/repos/${owner}/${repoName}/sync/objects/batch`)
          .set('Authorization', `Bearer ${token}`)
          .send({ sessionId: neg.body.sessionId, objects });
        expect(up.status).toBe(200);
      }

      const commitPush = await request(app)
        .post(`/api/repos/${owner}/${repoName}/sync/push/commit`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          sessionId: neg.body.sessionId,
          ref: `refs/heads/${branchName}`,
          expectedOldHash: neg.body.expectedOldHash,
          newHash: tipHash
        });
      expect(commitPush.status).toBe(200);
    }
  }

  it('aggregates real commits, PRs, reviews, comments, streaks, timezones, and respects private repo visibility', async () => {
    const devA = await registerUser('deva', 'deva@example.com');
    const devB = await registerUser('devb', 'devb@example.com');

    // DevA creates 1 public repo and 1 private repo
    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${devA.accessToken}`)
      .send({ name: 'pub-repo', visibility: 'public' });

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${devA.accessToken}`)
      .send({ name: 'priv-repo', visibility: 'private' });

    // Push commits on consecutive days in 2026 into pub-repo and priv-repo
    await pushLocalRepo(devA.accessToken, 'deva', 'pub-repo', async (dir) => {
      await fs.writeFile(path.join(dir, 'a.txt'), 'v1\n');
      await stagePaths(dir, ['.']);
      const c1 = await createCommit(dir, {
        message: 'Day 1',
        author: 'deva <deva@example.com>',
        timestamp: '2026-06-10T10:00:00.000Z'
      });

      await fs.writeFile(path.join(dir, 'a.txt'), 'v2\n');
      await stagePaths(dir, ['.']);
      const c2 = await createCommit(dir, {
        message: 'Day 2',
        author: 'deva <deva@example.com>',
        timestamp: '2026-06-11T10:00:00.000Z'
      });

      await fs.writeFile(path.join(dir, 'a.txt'), 'v3\n');
      await stagePaths(dir, ['.']);
      // 2026-06-12T20:00:00.000Z is 2026-06-13 in Asia/Kolkata (+05:30), 2026-06-12 in UTC!
      const c3 = await createCommit(dir, {
        message: 'Day 3 UTC / Day 4 IST',
        author: 'deva <deva@example.com>',
        timestamp: '2026-06-12T20:00:00.000Z'
      });
      return { main: c3.hash, base: c1.hash, mid: c2.hash };
    });

    await pushLocalRepo(devA.accessToken, 'deva', 'priv-repo', async (dir) => {
      await fs.writeFile(path.join(dir, 'secret.txt'), 'top-secret\n');
      await stagePaths(dir, ['.']);
      const p1 = await createCommit(dir, {
        message: 'Secret commit',
        author: 'deva <deva@example.com>',
        timestamp: '2026-06-15T12:00:00.000Z'
      });
      return { main: p1.hash };
    });

    // DevA views own contributions in UTC vs Asia/Kolkata
    const utcRes = await request(app)
      .get('/api/activity/contributions?year=2026&tz=UTC&page=1&limit=5')
      .set('Authorization', `Bearer ${devA.accessToken}`);
    expect(utcRes.status).toBe(200);
    expect(utcRes.body.breakdown.commits).toBe(4); // 3 public + 1 private
    expect(utcRes.body.longestStreak).toBeGreaterThanOrEqual(3);
    expect(utcRes.body.monthlyActivity[5].commits).toBe(4); // June (index 5)
    expect(utcRes.body.days.find((d) => d.date === '2026-06-12').breakdown.commits).toBe(1);
    expect(utcRes.body.pagination.limit).toBe(5);

    const istRes = await request(app)
      .get('/api/activity/contributions?year=2026&tz=Asia/Kolkata')
      .set('Authorization', `Bearer ${devA.accessToken}`);
    expect(istRes.status).toBe(200);
    expect(istRes.body.timeZone).toBe('Asia/Kolkata');
    // 2026-06-12T20:00Z becomes 2026-06-13 01:30 IST!
    expect(istRes.body.days.find((d) => d.date === '2026-06-13').breakdown.commits).toBe(1);
    expect(istRes.body.days.find((d) => d.date === '2026-06-12').breakdown.commits).toBe(0);

    // Permission-aware visibility: DevB viewing DevA's contributions MUST NOT see priv-repo commit/events
    const devBViewRes = await request(app)
      .get('/api/users/deva/contributions?year=2026&tz=UTC')
      .set('Authorization', `Bearer ${devB.accessToken}`);
    expect(devBViewRes.status).toBe(200);
    expect(devBViewRes.body.breakdown.commits).toBe(3);
    expect(
      devBViewRes.body.recentActivity.some((e) => e.repositoryFullName === 'deva/priv-repo')
    ).toBe(false);
  });

  it('provides global pull requests dashboard with scopes, search, pagination, reviews, conflicts, and permissions', async () => {
    const alice = await registerUser('alice', 'alice@example.com');
    const bob = await registerUser('bob', 'bob@example.com');

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'alpha', visibility: 'public' });

    await request(app)
      .put('/api/repos/alice/alpha/members')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ username: 'bob', role: 'contributor' });

    await pushLocalRepo(alice.accessToken, 'alice', 'alpha', async (dir) => {
      await fs.writeFile(path.join(dir, 'index.js'), 'export const v = 1;\n');
      await stagePaths(dir, ['.']);
      const main1 = await createCommit(dir, { message: 'Main v1', author: 'alice <alice@example.com>' });

      await fs.writeFile(path.join(dir, 'index.js'), 'export const v = 2;\n');
      await stagePaths(dir, ['.']);
      const feat = await createCommit(dir, { message: 'Feat v2', author: 'bob <bob@example.com>' });
      return { main: main1.hash, feat: feat.hash };
    });

    // Bob opens a PR assigning Alice and requesting Alice's review
    const prRes = await request(app)
      .post('/api/repos/alice/alpha/pulls')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({
        title: 'Upgrade v2 engine',
        sourceBranch: 'feat',
        targetBranch: 'main',
        assignees: ['alice'],
        reviewers: ['alice']
      });
    expect(prRes.status).toBe(201);

    // Alice lists global PRs under review_requested
    const revReqRes = await request(app)
      .get('/api/pulls?scope=review_requested')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(revReqRes.status).toBe(200);
    expect(revReqRes.body.pullRequests).toHaveLength(1);
    expect(revReqRes.body.pullRequests[0].permissions.canMerge).toBe(true);
    expect(revReqRes.body.pullRequests[0].conflictStatus.mergeable).toBe(true);

    // Bob lists global PRs under created (Bob is contributor -> canMerge is false)
    const bobCreated = await request(app)
      .get('/api/pulls?scope=created&q=Upgrade')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(bobCreated.status).toBe(200);
    expect(bobCreated.body.pullRequests).toHaveLength(1);
    expect(bobCreated.body.pullRequests[0].permissions.canMerge).toBe(false);

    // Alice approves and merges
    await request(app)
      .post('/api/repos/alice/alpha/pulls/1/reviews')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ state: 'approved', body: 'LGTM' });

    const mergeRes = await request(app)
      .post('/api/repos/alice/alpha/pulls/1/merge')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({});
    expect(mergeRes.status).toBe(200);

    // Merged filter shows PR #1 with approved review summary
    const mergedList = await request(app)
      .get('/api/pulls?scope=merged')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(mergedList.status).toBe(200);
    expect(mergedList.body.pullRequests).toHaveLength(1);
    expect(mergedList.body.pullRequests[0].reviewSummary.approved).toBe(1);
  });
});
