import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';

describe('Phase 6 API integration (Supertest): auth, tokens, repos, and RBAC', () => {
  let tempDir;
  let app;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-api-int-'));
    ({ app } = createApp({
      config: { storageRoot: tempDir, jwtAccessSecret: 'test-access', jwtRefreshSecret: 'test-refresh' },
      rateLimits: { authMax: 50, apiMax: 500 }
    }));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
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

  it('separates a personal workspace from public discovery and follows membership changes', async () => {
    const a = await registerUser('author','author@example.org');
    const b = await registerUser('reader','reader@example.org');
    const auth = user => 'Bearer ' + user.accessToken;
    const scope = '/api/repos?scope=workspace';
    const list = async user => (await request(app).get(scope).set('Authorization',auth(user)).expect(200)).body.repositories;
    await request(app).get(scope).expect(401);
    await request(app).post('/api/repos').set('Authorization',auth(a)).send({name:'Visible', visibility:'public'}).expect(201);
    expect((await list(a))[0].name).toBe('Visible');
    expect(await list(b)).toEqual([]);
    expect((await request(app).get('/api/repos')).body.repositories).toHaveLength(1);
    const members = '/api/repos/author/Visible/members';
    await request(app).put(members).set('Authorization',auth(a)).send({username:'reader',role:'viewer'}).expect(200);
    expect(await list(b)).toHaveLength(1);
    await request(app).delete(members+'/reader').set('Authorization',auth(a)).expect(200);
    expect(await list(b)).toEqual([]);
  });

  it('handles registration, login, refresh rotation, session revocation, and CLI PATs', async () => {
    const reg = await registerUser('mehak', 'mehak@example.com');
    expect(reg.user.passwordHash).toBeUndefined();
    expect(reg.accessToken).toBeTruthy();

    // Duplicate registration rejected
    const dup = await request(app).post('/api/auth/register').send({
      username: 'mehak',
      email: 'other@example.com',
      password: 'Password123!'
    });
    expect(dup.status).toBe(409);

    // Refresh token rotation
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: reg.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refreshToken).not.toBe(reg.refreshToken);

    // Old refresh token is now revoked
    const reuseOld = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: reg.refreshToken });
    expect(reuseOld.status).toBe(401);

    // Logout revokes current session immediately (even existing JWT with sid fails)
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .send({ refreshToken: refreshed.body.refreshToken });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`);
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.body.code).toBe('SESSION_REVOKED');

    // CLI login issues a scoped personal access token
    const cli = await request(app).post('/api/auth/cli/login').send({
      identifier: 'mehak',
      password: 'Password123!',
      tokenName: 'Work Laptop'
    });
    expect(cli.status).toBe(200);
    expect(cli.body.token.startsWith('bf_pat_')).toBe(true);

    const meViaPat = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${cli.body.token}`);
    expect(meViaPat.status).toBe(200);
    expect(meViaPat.body.authType).toBe('pat');

    // Revoke PAT
    const revokePat = await request(app)
      .delete(`/api/auth/tokens/${cli.body.tokenId}`)
      .set('Authorization', `Bearer ${cli.body.token}`);
    expect(revokePat.status).toBe(200);

    const meRevoked = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${cli.body.token}`);
    expect(meRevoked.status).toBe(401);
  });

  it('enforces repository visibility, stars/bookmarks, collaborator roles, and owner delete', async () => {
    const owner = await registerUser('owner1', 'owner1@example.com');
    const collab = await registerUser('alice', 'alice@example.com');
    const outsider = await registerUser('bob', 'bob@example.com');

    // Create private repo
    const createRes = await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'FlowStudio',
        description: 'Engine core',
        visibility: 'private'
      });
    expect(createRes.status).toBe(201);
    const repoId = createRes.body.repository.id;

    // CAS directory initialized on disk
    await expect(fs.access(path.join(tempDir, 'repos', repoId, 'objects'))).resolves.toBeUndefined();

    // Unauthenticated -> 401; outsider -> 404 (no private existence leak)
    expect((await request(app).get('/api/repos/owner1/FlowStudio')).status).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/repos/owner1/FlowStudio')
          .set('Authorization', `Bearer ${outsider.accessToken}`)
      ).status
    ).toBe(404);

    // Add alice as contributor
    const addCollab = await request(app)
      .put('/api/repos/owner1/FlowStudio/members')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ username: 'alice', role: 'contributor' });
    expect(addCollab.status).toBe(200);

    // Alice can read and star, but cannot PATCH metadata (requires administrator)
    expect(
      (
        await request(app)
          .get('/api/repos/owner1/FlowStudio')
          .set('Authorization', `Bearer ${collab.accessToken}`)
      ).status
    ).toBe(200);

    const starRes = await request(app)
      .post('/api/repos/owner1/FlowStudio/star')
      .set('Authorization', `Bearer ${collab.accessToken}`);
    expect(starRes.status).toBe(200);
    expect(starRes.body).toEqual({ ok: true, starred: true, starCount: 1 });

    const forbiddenPatch = await request(app)
      .patch('/api/repos/owner1/FlowStudio')
      .set('Authorization', `Bearer ${collab.accessToken}`)
      .send({ description: 'hacked' });
    expect(forbiddenPatch.status).toBe(403);

    // Promote alice to administrator -> can edit metadata & archive, still cannot delete
    await request(app)
      .put('/api/repos/owner1/FlowStudio/members')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ username: 'alice', role: 'administrator' });

    await request(app).delete('/api/repos/owner1/FlowStudio/members/alice')
      .set('Authorization', 'Bearer ' + collab.accessToken).expect(403);
    const adminPatch = await request(app)
      .patch('/api/repos/owner1/FlowStudio')
      .set('Authorization', `Bearer ${collab.accessToken}`)
      .send({ visibility: 'public', archived: true });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.repository.visibility).toBe('public');
    expect(adminPatch.body.repository.archived).toBe(true);

    const adminDelete = await request(app)
      .delete('/api/repos/owner1/FlowStudio')
      .set('Authorization', `Bearer ${collab.accessToken}`);
    expect(adminDelete.status).toBe(403);

    // Owner deletes repository & cleans CAS directory
    const ownerDelete = await request(app)
      .delete('/api/repos/owner1/FlowStudio')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(ownerDelete.status).toBe(200);
    await expect(fs.access(path.join(tempDir, 'repos', repoId))).rejects.toThrow();
  });

  it('applies rate limiting on authentication endpoints', async () => {
    const limited = createApp({
      config: { storageRoot: tempDir },
      rateLimits: { authMax: 2, apiMax: 100 }
    }).app;

    await request(limited).post('/api/auth/login').send({ identifier: 'x', password: 'y' });
    await request(limited).post('/api/auth/login').send({ identifier: 'x', password: 'y' });
    const third = await request(limited).post('/api/auth/login').send({ identifier: 'x', password: 'y' });

    expect(third.status).toBe(429);
    expect(third.body.code).toBe('RATE_LIMITED');
  });
});
