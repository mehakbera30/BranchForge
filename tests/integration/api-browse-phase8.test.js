import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addRemote,
  createCommit,
  initRepository,
  pushRemote,
  stagePaths
} from '@branchforge/core';
import { createApp } from '../../apps/api/src/app.js';

describe('Phase 8 API browse endpoints: branches, commits, tree, blob', () => {
  let tempDir;
  let server;
  let originUrl;
  let app;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p8-'));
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

  it('serves pushed branches, commit DAG, directory trees, README, and file blobs', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'mehak',
      email: 'mehak@example.com',
      password: 'Password123!'
    });
    const token = reg.body.accessToken;

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'FlowStudio', visibility: 'public' });

    const localRepo = path.join(tempDir, 'local');
    await initRepository(localRepo);
    await fs.mkdir(path.join(localRepo, 'src'), { recursive: true });
    await fs.writeFile(path.join(localRepo, 'README.md'), '# FlowStudio Live\n', 'utf8');
    await fs.writeFile(path.join(localRepo, 'src', 'engine.js'), 'export const ok = 1;\n', 'utf8');
    await stagePaths(localRepo, ['.']);
    const c1 = await createCommit(localRepo, { message: 'Initial snapshot' });

    await addRemote(localRepo, 'origin', `${originUrl}/mehak/FlowStudio`);
    await pushRemote(localRepo, 'origin', 'main', { token });

    const branchesRes = await request(app).get('/api/repos/mehak/FlowStudio/branches');
    expect(branchesRes.status).toBe(200);
    expect(branchesRes.body.branches[0]).toMatchObject({
      name: 'main',
      hash: c1.hash,
      isDefault: true,
      isProtected: true
    });

    const commitsRes = await request(app).get('/api/repos/mehak/FlowStudio/commits?ref=main');
    expect(commitsRes.status).toBe(200);
    expect(commitsRes.body.commits[0].message).toBe('Initial snapshot');

    const rootTree = await request(app).get('/api/repos/mehak/FlowStudio/tree?ref=main');
    expect(rootTree.status).toBe(200);
    expect(rootTree.body.entries.map((e) => e.name)).toEqual(['src', 'README.md']);
    expect(rootTree.body.readme.content).toBe('# FlowStudio Live\n');

    const srcTree = await request(app).get('/api/repos/mehak/FlowStudio/tree?ref=main&path=src');
    expect(srcTree.status).toBe(200);
    expect(srcTree.body.entries.map((e) => e.name)).toEqual(['engine.js']);

    const blobRes = await request(app).get('/api/repos/mehak/FlowStudio/blob?ref=main&path=src/engine.js');
    expect(blobRes.status).toBe(200);
    const languages=await request(app).get('/api/repos/mehak/FlowStudio/languages').expect(200);
    expect(languages.body.languages).toEqual({Markdown:1,JavaScript:1});
    await fs.writeFile(path.join(localRepo,'README.md'),'# Updated');
    await stagePaths(localRepo,['.']);
    await createCommit(localRepo,{message:'Update guide'});
    await pushRemote(localRepo,'origin','main',{token});
    const after=await request(app).get('/api/repos/mehak/FlowStudio/tree').expect(200);
    expect(after.body.entries.map(e=>e.subject)).toEqual(['Initial snapshot','Update guide']);
    const archive=await request(app).get('/api/repos/mehak/FlowStudio/archive').expect(200);
    expect(archive.headers['content-type']).toContain('application/zip');
    expect(blobRes.body.binary).toBe(false);
    expect(blobRes.body.content).toBe('export const ok = 1;\n');
  });
});
