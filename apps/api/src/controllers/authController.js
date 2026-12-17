import { sanitizeUser } from '../services/authService.js';
import { ValidationError, validateRegisterInput } from '../middleware/validate.js';

const REFRESH_COOKIE_NAME = 'bf_refresh_token';

function cookieOptions(config, req) {
  const isProd = config.nodeEnv === 'production';
  const isHttps = Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https');
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd || isHttps,
    path: '/api/auth',
    maxAge: (config.refreshTokenTtlDays || 7) * 24 * 60 * 60 * 1000
  };
}

function setRefreshCookie(res, refreshToken, config, req) {
  if (!refreshToken || typeof res.cookie !== 'function') return;
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions(config, req));
}

function clearRefreshCookie(res, config, req) {
  if (typeof res.clearCookie !== 'function') return;
  const opts = cookieOptions(config, req);
  delete opts.maxAge;
  res.clearCookie(REFRESH_COOKIE_NAME, opts);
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
        setRefreshCookie(res, result.refreshToken, config, req);
        res.status(201).json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async resend(req, res, next) {
      try {
        const { identifier, password } = req.body || {};
        if (typeof identifier !== 'string' || typeof password !== 'string')
          throw new ValidationError('Credentials required.');
        res.json(await authService.resend({ identifier, password }));
      } catch (error) { next(error); }
    },

    async login(req, res, next) {
      try {
        const identifier = req.body?.identifier || req.body?.username || req.body?.email;
        const password = String(req.body?.password || '');
        if (!identifier || !password) {
          throw new ValidationError('identifier and password are required.');
        }

        const result = await authService.login(
          { identifier, password, code: req.body?.code },
          { userAgent: req.headers['user-agent'], ipAddress: req.ip }
        );
        setRefreshCookie(res, result.refreshToken, config, req);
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
          { userAgent: req.headers['user-agent'] || 'forge-cli', ipAddress: req.ip }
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
        const refreshToken = String(
          req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE_NAME] || ''
        );
        if (!refreshToken) {
          clearRefreshCookie(res, config, req);
          throw new ValidationError('refreshToken is required.');
        }
        const result = await authService.refreshSession(refreshToken, {
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip
        });
        setRefreshCookie(res, result.refreshToken, config, req);
        res.json({ ok: true, ...result });
      } catch (error) {
        clearRefreshCookie(res, config, req);
        next(error);
      }
    },

    async logout(req, res, next) {
      try {
        const refreshToken =
          req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE_NAME] || null;
        await authService.logout(refreshToken, req.auth?.user?.id, req.auth?.sessionId);
        clearRefreshCookie(res, config, req);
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
