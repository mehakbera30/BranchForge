import { AuthError } from '../services/authService.js';
import { canPerformAction, resolveEffectiveRole } from '../services/permissions.js';

function extractBearer(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function createAuthMiddleware(authService, store) {
  async function optionalAuth(req, _res, next) {
    try {
      const token = extractBearer(req);
      req.auth = token ? await authService.authenticateBearer(token) : null;
      next();
    } catch (error) {
      next(error);
    }
  }

  async function bestEffortAuth(req, _res, next) {
    try {
      const token = extractBearer(req);
      req.auth = token ? await authService.authenticateBearer(token) : null;
    } catch {
      req.auth = null;
    }
    next();
  }

  async function requireAuth(req, _res, next) {
    try {
      const token = extractBearer(req);
      if (!token) {
        throw new AuthError('Authentication required.', 401, 'AUTH_REQUIRED');
      }
      req.auth = await authService.authenticateBearer(token);
      next();
    } catch (error) {
      next(error);
    }
  }

  function requireRepoAccess(action) {
    return async (req, res, next) => {
      try {
        const { owner, repo: repoName } = req.params;
        const repo = await store.findRepository(owner, repoName);
        if (!repo) {
          res.status(404).json({ ok: false, code: 'REPO_NOT_FOUND', message: 'Repository not found.' });
          return;
        }

        const userId = req.auth?.user?.id || null;
        const member = userId ? await store.findMember(repo.id, userId) : null;
        const role = resolveEffectiveRole(repo, userId, member);

        if (!role) {
          if (!userId) {
            res.status(401).json({ ok: false, code: 'AUTH_REQUIRED', message: 'Authentication required.' });
            return;
          }
          // Avoid leaking existence of private repos to unauthorized users
          res.status(404).json({ ok: false, code: 'REPO_NOT_FOUND', message: 'Repository not found.' });
          return;
        }

        if (!canPerformAction(role, action, { archived: repo.archived })) {
          const message = repo.archived
            ? 'Repository is archived and read-only.'
            : `Insufficient permissions: requires ${action} capability (your role: ${role}).`;
          res.status(403).json({
            ok: false,
            code: repo.archived ? 'REPO_ARCHIVED' : 'FORBIDDEN',
            message
          });
          return;
        }

        req.repo = repo;
        req.repoRole = role;
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  return { optionalAuth, bestEffortAuth, requireAuth, requireRepoAccess };
}
