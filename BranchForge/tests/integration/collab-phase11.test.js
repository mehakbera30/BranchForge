import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addRemote,
  checkoutTarget,
  createCommit,
  initRepository,
  pushRemote,
  stagePaths
} from '@branchforge/core';
import { createApp } from '../../apps/api/src/app.js';

describe('Phase 11 collaboration integration: PRs, inline reviews, conflicts, issues, notifications', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p11-'));
    ({ app } = createApp({
      config: { storageRoot: path.join(tempDir, 'storage') },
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
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('supports PR diffing, inline comments, reviews, notifications, issues, and conflicted PR resolution', async () => {
    const owner = (
      await request(app).post('/api/auth/register').send({
        username: 'mehak',
        email: 'mehak@example.com',
        password: 'Password123!'
      })
    ).body;
    const contrib = (
      await request(app).post('/api/auth/register').send({
        username: 'aarav',
        email: 'aarav@example.com',
        password: 'Password123!'
      })
    ).body;

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'CollabRepo', visibility: 'public' });

    await request(app)
      .put('/api/repos/mehak/CollabRepo/members')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ username: 'aarav', role: 'contributor' });

    // Seed diverged main & feature-auth branches
    const local = path.join(tempDir, 'local');
    await initRepository(local);
    await fs.writeFile(path.join(local, 'config.js'), 'export const limit = 10;\n', 'utf8');
    await stagePaths(local, ['.']);
    await createCommit(local, { message: 'Base config' });

    await addRemote(local, 'origin', `${originUrl}/mehak/CollabRepo`);
    await pushRemote(local, 'origin', 'main', { token: owner.accessToken });

    await checkoutTarget(local, 'feature-auth', { create: true });
    await fs.writeFile(path.join(local, 'config.js'), 'export const limit = 20;\n', 'utf8');
    await stagePaths(local, ['.']);
    await createCommit(local, { message: 'Feature raises limit to 20' });
    await pushRemote(local, 'origin', 'feature-auth', { token: contrib.accessToken });

    await checkoutTarget(local, 'main');
    await fs.writeFile(path.join(local, 'config.js'), 'export const limit = 15;\n', 'utf8');
    await stagePaths(local, ['.']);
    await createCommit(local, { message: 'Main sets limit to 15' });
    await pushRemote(local, 'origin', 'main', { token: owner.accessToken });

    // Contributor opens PR -> notifies owner
    const prRes = await request(app)
      .post('/api/repos/mehak/CollabRepo/pulls')
      .set('Authorization', `Bearer ${contrib.accessToken}`)
      .send({
        title: 'Increase rate limit',
        sourceBranch: 'feature-auth',
        targetBranch: 'main'
      });
    expect(prRes.status).toBe(201);
    const prNum = prRes.body.pullRequest.number;

    const ownerNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(ownerNotifs.body.notifications.length).toBeGreaterThanOrEqual(1);

    // Inline comment + Review
    const commentRes = await request(app)
      .post('/api/repos/mehak/CollabRepo/comments')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        targetType: 'pull_request',
        targetId: String(prNum),
        filePath: 'config.js',
        lineNumber: 1,
        body: 'Let us align on limit = 25.'
      });
    expect(commentRes.status).toBe(201);

    const reviewRes = await request(app)
      .post(`/api/repos/mehak/CollabRepo/pulls/${prNum}/reviews`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ state: 'changes_requested', body: 'Resolve config.js conflict.' });
    expect(reviewRes.status).toBe(201);

    // Inspect PR -> detects conflict on config.js
    const detailRes = await request(app).get(`/api/repos/mehak/CollabRepo/pulls/${prNum}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.mergeable).toBe(false);
    expect(detailRes.body.conflicts).toHaveLength(1);
    expect(detailRes.body.conflicts[0].path).toBe('config.js');
    expect(detailRes.body.comments).toHaveLength(1);

    // Merging without resolution -> 409 UNRESOLVED_CONFLICTS
    const mergeFail = await request(app)
      .post(`/api/repos/mehak/CollabRepo/pulls/${prNum}/merge`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({});
    expect(mergeFail.status).toBe(409);

    // Merging with leftover markers -> 400 CONFLICT_MARKERS_REMAIN
    const markerFail = await request(app)
      .post(`/api/repos/mehak/CollabRepo/pulls/${prNum}/merge`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        resolutions: [{ path: 'config.js', content: '<<<<<<< main\n=======\n>>>>>>> feature\n' }]
      });
    expect(markerFail.status).toBe(400);

    // Complete merge with clean resolution -> 200 merged + new blob readable on main
    const mergeOk = await request(app)
      .post(`/api/repos/mehak/CollabRepo/pulls/${prNum}/merge`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        resolutions: [{ path: 'config.js', content: 'export const limit = 25;\n' }]
      });
    expect(mergeOk.status).toBe(200);
    const historical = await request(app).get(`/api/repos/mehak/CollabRepo/pulls/${prNum}`).expect(200);
    expect(historical.body.diff.files.length).toBeGreaterThan(0);
    expect(historical.body.diff).toEqual(detailRes.body.diff);
    expect(historical.body.conflicts).toEqual([]);
    expect(mergeOk.body.pullRequest.status).toBe('merged');

    const blobAfter = await request(app).get(
      '/api/repos/mehak/CollabRepo/blob?ref=main&path=config.js'
    );
    expect(blobAfter.body.content).toBe('export const limit = 25;\n');

    // Issues CRUD
    const issCreate = await request(app)
      .post('/api/repos/mehak/CollabRepo/issues')
      .set('Authorization', `Bearer ${contrib.accessToken}`)
      .send({ title: 'Document limit env var', labels: ['docs'] });
    expect(issCreate.status).toBe(201);

    const issClose = await request(app)
      .patch(`/api/repos/mehak/CollabRepo/issues/${issCreate.body.issue.number}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'closed' });
    expect(issClose.body.issue.status).toBe('closed');
  });
});
