import { sanitizeUser } from '../services/authService.js';
import { ValidationError, validateRegisterInput } from '../middleware/validate.js';

const REFRESH_COOKIE_NAME = 'bf_refresh_token';

function parseRefreshCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === REFRESH_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function setRefreshCookie(res, refreshToken, config = {}) {
  if (!refreshToken) return;
  const maxAgeMs = (config.refreshTokenTtlDays || 7) * 24 * 60 * 60 * 1000;
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: Boolean(config.cookieSecure),
    sameSite: config.cookieSameSite || 'lax',
    path: '/api/auth',
    maxAge: maxAgeMs
  });
}

export function createAuthController(authService, store, config = {}) {
  return {
    async register(req, res, next) {
      try {
        const input = validateRegisterInput(req.body);
        const result = await authService.register(input, {
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip
        });
        setRefreshCookie(res, result.refreshToken, config);
        res.status(201).json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async login(req, res, next) {
      try {
        const identifier = req.body?.identifier || req.body?.username || req.body?.email;
        const password = String(req.body?.password || '');
        if (!identifier || !password) {
          throw new ValidationError('identifier and password are required.');
        }

        const result = await authService.login(
          { identifier, password, verificationCode: req.body?.verificationCode },
          { userAgent: req.headers['user-agent'], ipAddress: req.ip }
        );
        setRefreshCookie(res, result.refreshToken, config);
        res.json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async cliLogin(req, res, next) {
      try {
        const identifier = req.body?.identifier || req.body?.username || req.body?.email;
        const password = String(req.body?.password || '');
        const tokenName = String(req.body?.tokenName || 'BranchForge CLI').trim();

        if (!identifier || !password) {
          throw new ValidationError('identifier and password are required.');
        }

        const loginResult = await authService.login(
          { identifier, password },
          { cli: true, userAgent: req.headers['user-agent'] || 'forge-cli', ipAddress: req.ip }
        );
        const pat = await authService.createPersonalToken(loginResult.user.id, {
          name: tokenName,
          scopes: ['repo:read', 'repo:write'],
          expiresInDays: 90
        });

        res.json({
          ok: true,
          user: loginResult.user,
          token: pat.token,
          tokenId: pat.id,
          prefix: pat.prefix,
          expiresAt: pat.expiresAt
        });
      } catch (error) {
        next(error);
      }
    },

    async refresh(req, res, next) {
      try {
        const refreshToken = String(req.body?.refreshToken || parseRefreshCookie(req) || '');
        if (!refreshToken) {
          throw new ValidationError('refreshToken is required.');
        }
        const result = await authService.refreshSession(refreshToken, {
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip
        });
        setRefreshCookie(res, result.refreshToken, config);
        res.json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async logout(req, res, next) {
      try {
        const refreshToken = req.body?.refreshToken || parseRefreshCookie(req) || null;
        await authService.logout(refreshToken, req.auth?.user?.id, req.auth?.sessionId);
        res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' });
        res.json({ ok: true, message: 'Logged out successfully.' });
      } catch (error) {
        next(error);
      }
    },

    async me(req, res) {
      res.json({
        ok: true,
        user: sanitizeUser(req.auth.user),
        authType: req.auth.authType,
        scopes: req.auth.scopes
      });
    },

    async listSessions(req, res, next) {
      try {
        const sessions = await store.listUserSessions(req.auth.user.id);
        res.json({
          ok: true,
          sessions: sessions.map((s) => ({
            id: String(s.id || s._id),
            userAgent: s.userAgent,
            ipAddress: s.ipAddress,
            expiresAt: s.expiresAt,
            createdAt: s.createdAt,
            current: String(s.id || s._id) === req.auth.sessionId
          }))
        });
      } catch (error) {
        next(error);
      }
    },

    async revokeSession(req, res, next) {
      try {
        const revoked = await store.revokeSession(req.params.sessionId, req.auth.user.id);
        if (!revoked) {
          res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', message: 'Session not found.' });
          return;
        }
        res.json({ ok: true, revokedId: String(revoked.id || revoked._id) });
      } catch (error) {
        next(error);
      }
    },

    async listTokens(req, res, next) {
      try {
        const tokens = await store.listAccessTokens(req.auth.user.id);
        res.json({
          ok: true,
          tokens: tokens.map((t) => ({
            id: String(t.id || t._id),
            name: t.name,
            prefix: t.prefix,
            scopes: t.scopes,
            lastUsedAt: t.lastUsedAt,
            expiresAt: t.expiresAt,
            createdAt: t.createdAt
          }))
        });
      } catch (error) {
        next(error);
      }
    },

    async createToken(req, res, next) {
      try {
        const name = String(req.body?.name || '').trim();
        if (!name) {
          throw new ValidationError('Token name is required.');
        }
        const scopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['repo:read', 'repo:write'];
        const expiresInDays = req.body?.expiresInDays ? Number(req.body.expiresInDays) : null;

        const token = await authService.createPersonalToken(req.auth.user.id, {
          name,
          scopes,
          expiresInDays
        });
        res.status(201).json({ ok: true, token });
      } catch (error) {
        next(error);
      }
    },

    async revokeToken(req, res, next) {
      try {
        const revoked = await store.revokeAccessToken(req.params.tokenId, req.auth.user.id);
        if (!revoked) {
          res.status(404).json({ ok: false, code: 'TOKEN_NOT_FOUND', message: 'Token not found.' });
          return;
        }
        res.json({ ok: true, revokedId: String(revoked.id || revoked._id) });
      } catch (error) {
        next(error);
      }
    }
  };
}
