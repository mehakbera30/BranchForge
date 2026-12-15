import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiClientError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let refreshPromise = null;

async function attemptTokenRefresh() {
  if (refreshPromise) return refreshPromise;
  const { auth, setAuth, clearAuth } = useWorkspaceStore.getState();
  if (!auth.refreshToken) return null;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: auth.refreshToken })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.accessToken) {
        clearAuth();
        return null;
      }
      setAuth({
        user: data.user || auth.user,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken || auth.refreshToken
      });
      return data.accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest(path, { method = 'GET', body, token, _retried = false } = {}) {
  const storedToken = token ?? useWorkspaceStore.getState().auth.accessToken;
  const headers = { 'Content-Type': 'application/json' };
  if (storedToken) {
    headers.Authorization = `Bearer ${storedToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  if (
    res.status === 401 &&
    !_retried &&
    !token &&
    path !== '/auth/refresh' &&
    path !== '/auth/login' &&
    path !== '/auth/register' &&
    useWorkspaceStore.getState().auth.refreshToken
  ) {
    const newToken = await attemptTokenRefresh();
    if (newToken) {
      return apiRequest(path, { method, body, token: newToken, _retried: true });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(
      [data.message || `Request failed (${res.status})`, data.hint].filter(Boolean).join(' '),
      res.status,
      data.code || 'API_ERROR'
    );
  }
  return data;
}

export const api = {
  health: () => apiRequest('/health'),
  login: (payload) => apiRequest('/auth/login', { method: 'POST', body: payload }),
  register: (payload) => apiRequest('/auth/register', { method: 'POST', body: payload }),
  refreshSession: (refreshToken) =>
    apiRequest('/auth/refresh', { method: 'POST', body: { refreshToken } }),
  logout: (refreshToken) => apiRequest('/auth/logout', { method: 'POST', body: { refreshToken } }),
  me: () => apiRequest('/auth/me'),
  listTokens: () => apiRequest('/auth/tokens'),
  createToken: (payload) => apiRequest('/auth/tokens', { method: 'POST', body: payload }),
  revokeToken: (id) => apiRequest(`/auth/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listRepos: () => apiRequest('/repos'),
  createRepo: (payload) => apiRequest('/repos', { method: 'POST', body: payload }),
  getRepo: (owner, repo) => apiRequest(`/repos/${owner}/${repo}`),
  updateRepo: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}`, { method: 'PATCH', body: payload }),
  deleteRepo: (owner, repo) =>
    apiRequest(`/repos/${owner}/${repo}`, { method: 'DELETE' }),
  listMembers: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/members`),
  upsertMember: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/members`, { method: 'PUT', body: payload }),
  removeMember: (owner, repo, username) =>
    apiRequest(`/repos/${owner}/${repo}/members/${encodeURIComponent(username)}`, {
      method: 'DELETE'
    }),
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
  updatePullRequest: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls/${number}`, { method: 'PATCH', body: payload }),
  submitReview: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls/${number}/reviews`, { method: 'POST', body: payload }),
  mergePullRequest: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/pulls/${number}/merge`, { method: 'POST', body: payload }),
  listGlobalPullRequests: ({ scope = 'all', status = 'all', repo = '', q = '', page = 1, limit = 15 } = {}) => {
    const params = new URLSearchParams({
      scope,
      status,
      page: String(page),
      limit: String(limit)
    });
    if (repo) params.set('repo', repo);
    if (q) params.set('q', q);
    return apiRequest(`/pulls?${params.toString()}`);
  },
  listIssues: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/issues`),
  getInsights: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/insights`),
  createIssue: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/issues`, { method: 'POST', body: payload }),
  updateIssue: (owner, repo, number, payload) =>
    apiRequest(`/repos/${owner}/${repo}/issues/${number}`, { method: 'PATCH', body: payload }),
  listComments: (owner, repo, targetType, targetId) =>
    apiRequest(
      `/repos/${owner}/${repo}/comments?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(String(targetId))}`
    ),
  createComment: (owner, repo, payload) =>
    apiRequest(`/repos/${owner}/${repo}/comments`, { method: 'POST', body: payload }),
  listEvents: (owner, repo) => apiRequest(`/repos/${owner}/${repo}/events`),
  listNotifications: () => apiRequest('/notifications'),
  getContributions: ({ year, tz, page = 1, limit = 10 } = {}) => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit)
    });
    if (year) params.set('year', String(year));
    if (tz) params.set('tz', tz);
    return apiRequest(`/activity/contributions?${params.toString()}`);
  }
};
