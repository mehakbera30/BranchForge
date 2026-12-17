import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addRemote,
  createCommit,
  createTag,
  deleteTag,
  getRepositoryStats,
  initRepository,
  listTags,
  pushRemote,
  stagePaths
} from '@branchforge/core';
import { createApp } from '../../apps/api/src/app.js';

describe('Phase 12: Tags, storage intelligence, and insights API', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p12-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('creates lightweight & annotated tags and computes separate deduplication vs compression stats', async () => {
    await initRepository(tempDir);
    const sharedBody = 'export const repeated = "BranchForge CAS";\n'.repeat(25);
    await fs.writeFile(path.join(tempDir, 'shared.js'), sharedBody, 'utf8');
    await fs.writeFile(path.join(tempDir, 'main.js'), 'console.log(1);\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    const c1 = await createCommit(tempDir, { message: 'Commit 1' });

    // Second commit reuses shared.js unchanged across 2 snapshots
    await fs.writeFile(path.join(tempDir, 'main.js'), 'console.log(2);\n', 'utf8');
    await stagePaths(tempDir, ['main.js']);
    const c2 = await createCommit(tempDir, { message: 'Commit 2' });

    await createTag(tempDir, 'v0.1.0', c1.hash);
    await createTag(tempDir, 'v0.2.0', c2.hash, {
      annotated: true,
      message: 'Second release'
    });

    const tags = await listTags(tempDir);
    expect(tags.tags.map((t) => [t.name, t.annotated])).toEqual([
      ['v0.1.0', false],
      ['v0.2.0', true]
    ]);

    await deleteTag(tempDir, 'v0.1.0');
    expect((await listTags(tempDir)).tags).toHaveLength(1);

    const stats = await getRepositoryStats(tempDir);
    expect(stats.commitCount).toBe(2);
    expect(stats.tagCount).toBe(1);
    expect(stats.historicalLogicalBytes).toBeGreaterThan(stats.uniqueBlobRawBytes);
    expect(stats.deduplicationRatio).toBeGreaterThan(1);
    expect(stats.compressionRatio).toBeGreaterThan(1);
    expect(stats.fileFrequency[0]).toEqual({ path: 'main.js', changes: 2 });
  });

  it('serves measured /insights metrics on the hosting API', async () => {
    const { app } = createApp({
      config: { storageRoot: path.join(tempDir, 'storage') },
      rateLimits: { authMax: 100, apiMax: 1000 }
    });

    let server;
    let originUrl;
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        originUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    try {
      const reg = await request(app).post('/api/auth/register').send({
        username: 'mehak',
        email: 'mehak@example.com',
        password: 'Password123!'
      });
      const token = reg.body.accessToken;

      await request(app)
        .post('/api/repos')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'InsightsRepo', visibility: 'public' });

      const local = path.join(tempDir, 'local');
      await initRepository(local);
      await fs.writeFile(path.join(local, 'big.txt'), 'BranchForge '.repeat(60), 'utf8');
      await stagePaths(local, ['.']);
      await createCommit(local, { message: 'Seed insights' });
      await addRemote(local, 'origin', `${originUrl}/mehak/InsightsRepo`);
      await pushRemote(local, 'origin', 'main', { token });

      const insights = await request(app).get('/api/repos/mehak/InsightsRepo/insights');
      expect(insights.status).toBe(200);
      expect(insights.body.commitCount).toBe(1);
      expect(insights.body.compressionRatio).toBeGreaterThan(1);
      expect(insights.body.contributors[0].commits).toBe(1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
