import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

const API_BASE = import.meta.env?.VITE_API_URL || '/api';

const AUTH_NO_REFRESH_PATHS = new Set([
  '/auth/login',
  '/auth/resend',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout'
]);

export class ApiClientError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let activeRefreshPromise = null;

export function resetRefreshState() {
  activeRefreshPromise = null;
}

/**
 * Renew the in-memory access token using the HttpOnly refresh cookie (or an
 * in-memory refreshToken when provided in non-cookie test environments).
 * Concurrent callers share a single in-flight refresh request.
 */
export async function refreshAuthSession(fetchImpl = fetch) {
  if (!activeRefreshPromise) {
    activeRefreshPromise = (async () => {
      const store = useWorkspaceStore.getState();
      const body = store.auth.refreshToken
        ? { refreshToken: store.auth.refreshToken }
        : {};

      let res;
      try {
        res = await fetchImpl(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(body)
        });
      } catch (error) {
        throw new ApiClientError(
          `Unable to reach authentication server: ${error.message}`,
          0,
          'NETWORK_ERROR'
        );
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.accessToken) {
        const message =
          data.message || 'Your session has expired. Please sign in again to continue.';
        store.expireSession(message);
        throw new ApiClientError(message, res.status || 401, data.code || 'SESSION_EXPIRED');
      }

      store.setAuth({
        user: data.user || store.auth.user,
        accessToken: data.accessToken,
        // Browser stores rotated refresh token in HttpOnly cookie; preserve only if caller passed one in memory
        refreshToken: store.auth.refreshToken ? data.refreshToken || null : null
      });

      return data.accessToken;
    })().finally(() => {
      activeRefreshPromise = null;
    });
  }

  return activeRefreshPromise;
}

export async function apiRequest(
  path,
  { method = 'GET', body, token, binary = false, _retried = false, fetchImpl = fetch } = {}
) {
  const store = useWorkspaceStore.getState();
  const storedToken = token ?? store.auth.accessToken;
  const headers = { 'Content-Type': 'application/json' };
  if (storedToken) {
    headers.Authorization = `Bearer ${storedToken}`;
  }

  const res = await fetchImpl(`${API_BASE}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined
  });

  if (
    res.status === 401 &&
    !_retried &&
    !AUTH_NO_REFRESH_PATHS.has(path) &&
    (storedToken || store.auth.user || store.auth.refreshToken)
  ) {
    const current = useWorkspaceStore.getState().auth;
    if (store.auth.user?.id !== current.user?.id) {
      throw new ApiClientError('Session changed.', 401, 'SESSION_CHANGED');
    }

    // Reuse token if another request already renewed it.
    const newAccessToken =
      current.accessToken && current.accessToken !== storedToken &&
      storedToken === store.auth.accessToken
        ? current.accessToken
        : await refreshAuthSession(fetchImpl);
    return apiRequest(path, {
      method,
      body,
      token: newAccessToken,
      binary,
      _retried: true,
      fetchImpl
    });
  }

  if (binary && res.ok) return res.blob();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(
      data.message || `Request failed (${res.status})`,
      res.status,
      data.code || 'API_ERROR'
    );
  }
  return data;
}

export const api = {
  health: () => apiRequest('/health'),
  login: (payload) => apiRequest('/auth/login', { method: 'POST', body: payload }),
  resend: (payload) => apiRequest('/auth/resend', { method: 'POST', body: payload }),
  register: (payload) => apiRequest('/auth/register', { method: 'POST', body: payload }),
  refresh: () => refreshAuthSession(),
  logout: (refreshToken) =>
    apiRequest('/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {}
    }),
  workspace: () => apiRequest('/repos?scope=workspace'),
  updateRepo: (fullName, body) => apiRequest('/repos/' + fullName, { method: 'PATCH', body }),
  members: fullName => apiRequest('/repos/' + fullName + '/members'),
  saveMember: (fullName, body) => apiRequest('/repos/' + fullName + '/members', { method: 'PUT', body }),
  removeMember: (fullName, username) => apiRequest('/repos/' + fullName + '/members/' + encodeURIComponent(username), { method: 'DELETE' }),
  listRepos: () => apiRequest('/repos'),
  createRepo: (payload) => apiRequest('/repos', { method: 'POST', body: payload }),
  getRepo: (owner, repo) => apiRequest(`/repos/${owner}/${repo}`),
  toggleStar: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/star`, { method: 'POST' }),
  listBranches: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/branches`),
  listCommits: (owner, repo, ref = 'main', all = false) =>
    apiRequest(
      `/repos/${owner}/${repo}/commits?${all ? 'all=true&limit=100' : `ref=${encodeURIComponent(ref)}`}`
    ),
  compareCommits: (owner, repo, base, target) =>
    apiRequest(
      `/repos/${owner}/${repo}/compare?base=${encodeURIComponent(base)}&target=${encodeURIComponent(target)}`
    ),
  getTree: (owner, repo, ref = 'main', path = '') =>
    apiRequest(
      `/repos/${owner}/${repo}/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
    ),
  getBlob: (owner, repo, ref = 'main', path = '') =>
    apiRequest(
      `/repos/${owner}/${repo}/blob?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
    ),
  listPullRequests: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/pulls`),
  createPullRequest: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls`, { method: 'POST', body: payload }),
  getPullRequest: (owner, repo, number) => apiRequest(`/repos/${owner}/${repo}/pulls/${number}`),
  submitReview: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls/${number}/reviews`, { method: 'POST', body: payload }),
  mergePullRequest: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls/${number}/merge`, { method: 'POST', body: payload }),
  listIssues: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/issues`),
  getInsights: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/insights`),
  createIssue: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/issues`, { method: 'POST', body: payload }),
  updateIssue: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/issues/${number}`, { method: 'PATCH', body: payload }),
  createComment: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/comments`, { method: 'POST', body: payload }),
  listNotifications: () => apiRequest('/notifications')
};
