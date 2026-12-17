import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import {
  apiRequest,
  refreshAuthSession,
  resetRefreshState
} from '../../apps/web/src/services/apiClient.js';
import { useWorkspaceStore } from '../../apps/web/src/stores/useWorkspaceStore.js';

/**
 * Minimal browser-like cookie jar + fetch bridge targeting a live Express server
 * so HttpOnly cookie rotation and single-flight renewal are verified end-to-end.
 */
function createCookieJarFetch(origin) {
  const cookies = new Map();
  let refreshCallCount = 0;

  const fetchImpl = async (input, init = {}) => {
    const rawUrl = String(input);
    const url = rawUrl.startsWith('http') ? rawUrl : `${origin}${rawUrl}`;
    const parsed = new URL(url);

    if (parsed.pathname === '/api/auth/refresh') {
      refreshCallCount += 1;
    }

    const headers = new Headers(init.headers || {});
    const cookiePairs = [];
    for (const [name, c] of cookies.entries()) {
      if (parsed.pathname.startsWith(c.path || '/')) {
        cookiePairs.push(`${name}=${c.value}`);
      }
    }
    if (cookiePairs.length > 0 && init.credentials !== 'omit') {
      headers.set('Cookie', cookiePairs.join('; '));
    }

    const res = await fetch(url, { ...init, headers });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const [nv, ...attrs] = sc.split(';').map((s) => s.trim());
      const eq = nv.indexOf('=');
      if (eq === -1) continue;
      const name = nv.slice(0, eq);
      const value = nv.slice(eq + 1);
      const pathAttr = attrs.find((a) => a.toLowerCase().startsWith('path='));
      const cookiePath = pathAttr ? pathAttr.split('=')[1] : '/';
      if (!value || attrs.some((a) => a.toLowerCase().startsWith('max-age=0'))) {
        cookies.delete(name);
      } else {
        cookies.set(name, { value, path: cookiePath, raw: sc });
      }
    }
    return res;
  };

  return {
    fetchImpl,
    getCookie: (name) => cookies.get(name),
    getRefreshCallCount: () => refreshCallCount
  };
}

describe('Phase 15: HttpOnly refresh cookies, single-flight token renewal, logout, and draft preservation', () => {
  let tempDir;
  let server;
  let origin;
  let app;

  beforeEach(async () => {
    resetRefreshState();
    useWorkspaceStore.getState().clearAuth();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p15-auth-'));

    ({ app } = createApp({
      config: {
        storageRoot: tempDir,
        jwtAccessSecret: 'p15-auth-acc',
        jwtRefreshSecret: 'p15-auth-ref',
        accessTokenTtl: '1s'
      },
      rateLimits: { authMax: 100, apiMax: 1000 }
    }));

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        origin = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    resetRefreshState();
    useWorkspaceStore.getState().clearAuth();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('sets HttpOnly refresh cookie, renews expired tokens once for concurrent requests, and revokes on logout', async () => {
    const jar = createCookieJarFetch(origin);

    // Freeze only Date so network I/O and test timeouts remain real.
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1. Register via browser-style fetch -> receives HttpOnly bf_refresh_token cookie
    const regData = await apiRequest('/auth/register', {
      method: 'POST',
      body: {
        username: 'mehak',
        email: 'mehak@example.com',
        password: 'Password123!'
      },
      fetchImpl: jar.fetchImpl
    });

    const cookie = jar.getCookie('bf_refresh_token');
    expect(cookie).toBeTruthy();
    expect(cookie.raw.toLowerCase()).toContain('httponly');

    // Store ONLY user + in-memory accessToken (refreshToken stays in HttpOnly cookie!)
    useWorkspaceStore.getState().setAuth({
      user: regData.user,
      accessToken: regData.accessToken,
      refreshToken: null
    });

    // Create a private repo before access token expires
    await apiRequest('/repos', {
      method: 'POST',
      body: { name: 'SecretApp', visibility: 'private' },
      fetchImpl: jar.fetchImpl
    });

    // Expire the initial access token without expiring the replacement.
    vi.setSystemTime(Date.now() + 2000);

    // 2. Fire 5 simultaneous authenticated requests after access token expiry
    const results = await Promise.all([
      apiRequest('/repos/mehak/SecretApp', { fetchImpl: jar.fetchImpl }),
      apiRequest('/repos/mehak/SecretApp/branches', { fetchImpl: jar.fetchImpl }),
      apiRequest('/repos/mehak/SecretApp/pulls', { fetchImpl: jar.fetchImpl }),
      apiRequest('/repos/mehak/SecretApp/issues', { fetchImpl: jar.fetchImpl }),
      apiRequest('/notifications', { fetchImpl: jar.fetchImpl })
    ]);

    expect(results).toHaveLength(5);
    expect(results[0].repository.name).toBe('SecretApp');
    // Crucial: all 5 expired requests shared ONE refresh operation
    expect(jar.getRefreshCallCount()).toBe(1);
    expect(useWorkspaceStore.getState().auth.accessToken).not.toBe(regData.accessToken);

    // 3. Save an unsaved review comment draft, then revoke session server-side while cookie is still present
    const draftKey = 'mehak/SecretApp/pr/1';
    useWorkspaceStore.getState().setReviewDraft(draftKey, {
      activeTarget: { filePath: 'src/App.jsx', lineNumber: 12 },
      body: 'Unsaved review feedback during session expiry'
    });

    const sessionsRes = await apiRequest('/auth/sessions', { fetchImpl: jar.fetchImpl });
    const currentSession = sessionsRes.sessions.find((s) => s.current);
    expect(currentSession).toBeTruthy();
    await apiRequest(`/auth/sessions/${currentSession.id}`, {
      method: 'DELETE',
      fetchImpl: jar.fetchImpl
    });

    // Next refresh attempt with revoked cookie -> 401, sets session expiration message & preserves review draft
    await expect(refreshAuthSession(jar.fetchImpl)).rejects.toMatchObject({
      status: 401
    });
    expect(useWorkspaceStore.getState().auth.user).toBeNull();
    expect(useWorkspaceStore.getState().sessionNotice).toMatch(/expired|invalid/i);
    expect(useWorkspaceStore.getState().reviewDrafts[draftKey]).toEqual({
      activeTarget: { filePath: 'src/App.jsx', lineNumber: 12 },
      body: 'Unsaved review feedback during session expiry'
    });

    // 4. Sign back in and verify logout revokes & clears HttpOnly cookie even with expired access token
    const loginData = await apiRequest('/auth/login', {
      method: 'POST',
      body: { identifier: 'mehak', password: 'Password123!' },
      fetchImpl: jar.fetchImpl
    });
    useWorkspaceStore.getState().setAuth({
      user: loginData.user,
      accessToken: loginData.accessToken,
      refreshToken: null
    });
    expect(jar.getCookie('bf_refresh_token')).toBeTruthy();

    vi.setSystemTime(Date.now() + 2000);
    const logoutRes = await apiRequest('/auth/logout', {
      method: 'POST',
      body: {},
      fetchImpl: jar.fetchImpl
    });
    expect(logoutRes.ok).toBe(true);
    expect(jar.getCookie('bf_refresh_token')).toBeUndefined();
  });

  it('persists zero secret tokens in Zustand localStorage partialize and supports cookie-only /auth/refresh', async () => {
    const agent = request.agent(app);
    const reg = await agent.post('/api/auth/register').send({
      username: 'cookieuser',
      email: 'cookie@example.com',
      password: 'Password123!'
    });
    expect(reg.status).toBe(201);

    // Cookie-only refresh (empty JSON body) succeeds and rotates token
    const refRes = await agent.post('/api/auth/refresh').send({});
    expect(refRes.status).toBe(200);
    expect(refRes.body.accessToken).toBeTruthy();

    // Verify Zustand persist partialize strips accessToken and refreshToken
    useWorkspaceStore.getState().setAuth({
      user: reg.body.user,
      accessToken: refRes.body.accessToken,
      refreshToken: refRes.body.refreshToken
    });
    const partialize = useWorkspaceStore.persist.getOptions().partialize;
    const persisted = partialize(useWorkspaceStore.getState());
    expect(persisted.auth.user.username).toBe('cookieuser');
    expect(persisted.auth.accessToken).toBeNull();
    expect(persisted.auth.refreshToken).toBeNull();
  });
});
