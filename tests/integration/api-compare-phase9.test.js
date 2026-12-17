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

describe('Phase 9 API multi-branch commits & two-commit comparison', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p9-'));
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

  it('serves multi-branch commit DAG (?all=true) and computes two-commit diff (/compare)', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'mehak',
      email: 'mehak@example.com',
      password: 'Password123!'
    });
    const token = reg.body.accessToken;

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'GraphRepo', visibility: 'public' });

    const local = path.join(tempDir, 'local');
    await initRepository(local);
    await fs.writeFile(path.join(local, 'app.js'), 'const v = 1;\n', 'utf8');
    await stagePaths(local, ['.']);
    const c1 = await createCommit(local, { message: 'Root' });

    await addRemote(local, 'origin', `${originUrl}/mehak/GraphRepo`);
    await pushRemote(local, 'origin', 'main', { token });

    await checkoutTarget(local, 'feat', { create: true });
    await fs.writeFile(path.join(local, 'app.js'), 'const v = 2;\n', 'utf8');
    await fs.writeFile(path.join(local, 'feat.js'), 'export const f = true;\n', 'utf8');
    await stagePaths(local, ['.']);
    const c2 = await createCommit(local, { message: 'Feature commit' });
    await pushRemote(local, 'origin', 'feat', { token });

    const allCommits = await request(app).get('/api/repos/mehak/GraphRepo/commits?all=true');
    expect(allCommits.status).toBe(200);
    expect(allCommits.body.commits.map((c) => c.hash)).toContain(c1.hash);
    expect(allCommits.body.commits.map((c) => c.hash)).toContain(c2.hash);

    const initial = await request(app).get('/api/repos/mehak/GraphRepo/compare?base=~empty&target='+c1.hash);
    expect(initial.status).toBe(200);
    expect(initial.body.files[0].filePath).toBe('app.js');
    expect(initial.body.summary.deletions).toBe(0);
    await request(app).get('/api/repos/mehak/GraphRepo/compare?base=~empty&target='+c2.hash).expect(400);

    const cmp = await request(app).get(
      `/api/repos/mehak/GraphRepo/compare?base=${c1.hash}&target=${c2.hash}`
    );
    expect(cmp.status).toBe(200);
    expect(cmp.body.summary).toEqual({ filesChanged: 2, additions: 2, deletions: 1 });
    expect(cmp.body.files.map((f) => f.filePath)).toEqual(['app.js', 'feat.js']);
  });
});
