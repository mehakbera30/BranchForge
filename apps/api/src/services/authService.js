import { sendCode } from './mail.js';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const BCRYPT_ROUNDS = 10;

export class AuthError extends Error {
  constructor(message, statusCode = 401, code = 'UNAUTHORIZED') {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function hashSecret(rawValue) {
  return crypto.createHash('sha256').update(String(rawValue)).digest('hex');
}

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

export function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: String(user.id || user._id),
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    bio: user.bio || '',
    createdAt: user.createdAt
  };
}

/**
 * Auth service handling JWT access tokens, rotating refresh sessions,
 * CLI login, and personal access tokens (bf_pat_*).
 */
export function createAuthService(store, config) {
  function signAccessToken(user, sessionId) {
    return jwt.sign(
      {
        sub: String(user.id || user._id),
        username: user.username,
        sid: sessionId ? String(sessionId) : null
      },
      config.jwtAccessSecret,
      { expiresIn: config.accessTokenTtl }
    );
  }

  async function issueSessionTokens(user, meta = {}) {
    const rawRefreshToken = crypto.randomBytes(48).toString('hex');
    const refreshTokenHash = hashSecret(rawRefreshToken);
    const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

    const session = await store.createSession({
      userId: user.id || user._id,
      refreshTokenHash,
      userAgent: meta.userAgent || '',
      ipAddress: meta.ipAddress || '',
      expiresAt
    });

    const accessToken = signAccessToken(user, session.id || session._id);
    return {
      accessToken,
      refreshToken: rawRefreshToken,
      sessionId: String(session.id || session._id),
      expiresAt: expiresAt.toISOString()
    };
  }

  function digest(user, code) {
    return crypto.createHmac('sha256', config.jwtRefreshSecret)
      .update('verify:' + user.id + ':' + code).digest('hex');
  }

  async function deliver(user) {
    if (!config.emailVerification)
      throw new AuthError('Email delivery is disabled. Contact the administrator.', 503, 'MAIL_DISABLED');
    if (user.challenge.sentAt > Date.now() - 60000)
      throw new AuthError('Wait one minute between emails.', 429, 'RESEND_LIMIT');
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = {
      revision: crypto.randomUUID(), hash: digest(user, code),
      sentAt: Date.now(), expires: Date.now() + 600000, attempts: 5
    };
    if (!await store.changeChallenge(user.id, user.challenge.revision, challenge))
      throw new AuthError('Please retry.', 409, 'CHALLENGE_CHANGED');
    try {
      await (config.sendCode || sendCode)(config.smtp, user.email, code);
    } catch {
      throw new AuthError('Email delivery failed. Retry sending in one minute.', 503, 'MAIL_FAILED');
    }
    return { verificationRequired: true };
  }

  async function register({ username, email, displayName, password }, meta = {}) {
    const existingUsername = await store.findUserByUsername(username.toLowerCase());
    if (existingUsername) {
      throw new AuthError('Username is already taken.', 409, 'USERNAME_TAKEN');
    }
    const existingEmail = await store.findUserByEmail(email.toLowerCase());
    if (existingEmail) {
      throw new AuthError('Email is already registered.', 409, 'EMAIL_TAKEN');
    }

    const passwordHash = await hashPassword(password);
    const user = await store.createUser({
      username: username.toLowerCase(),
      email: email.toLowerCase(),
      displayName: displayName || username,
      ...(config.emailVerification && {
        pendingVerification: true, challenge: { revision: crypto.randomUUID() }
      }),
      passwordHash
    });

    if (user.pendingVerification) return deliver(user);
    const tokens = await issueSessionTokens(user, meta);
    return { user: sanitizeUser(user), ...tokens };
  }

  async function credentials({ identifier, password }) {
    const normalized = String(identifier || '').trim().toLowerCase();
    const user = normalized.includes('@')
      ? await store.findUserByEmail(normalized)
      : await store.findUserByUsername(normalized);

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new AuthError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
    }

    return user;
  }

  async function resend(input) {
    const user = await credentials(input);
    if (!user.pendingVerification) throw new AuthError('Sign in to continue.', 409, 'ALREADY_VERIFIED');
    return deliver(user);
  }

  async function login(input, meta = {}) {
    const user = await credentials(input);
    if (user.pendingVerification) {
      if (!input.code) throw new AuthError('Verify your email in the web app first.', 403, 'VERIFY_REQUIRED');
      const c = user.challenge;
      if (!c?.attempts || c.expires <= Date.now())
        throw new AuthError('Request a new code.', 403, 'CODE_EXPIRED');
      const valid = typeof input.code === 'string' && /^[0-9]{6}$/.test(input.code) &&
        crypto.timingSafeEqual(Buffer.from(c.hash), Buffer.from(digest(user, input.code)));
      const next = valid ? null : { ...c, revision: crypto.randomUUID(), attempts: c.attempts - 1 };
      if (!await store.changeChallenge(user.id, c.revision, next))
        throw new AuthError('Code changed. Try again.', 409, 'CHALLENGE_CHANGED');
      if (!valid) throw new AuthError('Incorrect verification code.', 403, 'INVALID_CODE');
    }
    const tokens = await issueSessionTokens(user, meta);
    return { user: sanitizeUser(user), ...tokens };
  }

  async function refreshSession(rawRefreshToken, meta = {}) {
    const tokenHash = hashSecret(rawRefreshToken);
    const session = await store.findSessionByRefreshHash(tokenHash);

    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      throw new AuthError('Refresh token is invalid or expired.', 401, 'INVALID_REFRESH_TOKEN');
    }

    const user = await store.findUserById(session.userId);
    if (!user) {
      throw new AuthError('Account no longer exists.', 401, 'USER_NOT_FOUND');
    }

    // Rotate refresh token: revoke old session and issue a new one
    await store.revokeSession(session.id || session._id, user.id || user._id);
    const tokens = await issueSessionTokens(user, meta);
    return { user: sanitizeUser(user), ...tokens };
  }

  async function logout(rawRefreshToken, userId, sessionId = null) {
    if (rawRefreshToken) {
      const session = await store.findSessionByRefreshHash(hashSecret(rawRefreshToken));
      if (session) {
        await store.revokeSession(session.id || session._id, session.userId);
      }
      return;
    }
    if (sessionId && userId) {
      await store.revokeSession(sessionId, userId);
    }
  }

  async function createPersonalToken(userId, { name, scopes = ['repo:read', 'repo:write'], expiresInDays = null }) {
    const rawSecret = crypto.randomBytes(24).toString('hex');
    const plainToken = `bf_pat_${rawSecret}`;
    const prefix = plainToken.slice(0, 14);
    const tokenHash = hashSecret(plainToken);
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const record = await store.createAccessToken({
      userId,
      name,
      tokenHash,
      prefix,
      scopes,
      expiresAt
    });

    return {
      id: String(record.id || record._id),
      name: record.name,
      prefix: record.prefix,
      scopes: record.scopes,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      token: plainToken
    };
  }

  async function authenticateBearer(bearerToken) {
    if (!bearerToken) return null;

    if (bearerToken.startsWith('bf_pat_')) {
      const record = await store.findAccessTokenByHash(hashSecret(bearerToken));
      if (!record || record.revokedAt) {
        throw new AuthError('Personal access token is invalid or revoked.', 401, 'INVALID_PAT');
      }
      if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
        throw new AuthError('Personal access token has expired.', 401, 'EXPIRED_PAT');
      }
      const user = await store.findUserById(record.userId);
      if (!user) {
        throw new AuthError('Token owner not found.', 401, 'USER_NOT_FOUND');
      }
      await store.touchAccessToken(record.id || record._id);
      return {
        user: sanitizeUser(user),
        authType: 'pat',
        scopes: record.scopes,
        tokenId: String(record.id || record._id),
        sessionId: null
      };
    }

    let payload;
    try {
      payload = jwt.verify(bearerToken, config.jwtAccessSecret);
    } catch {
      throw new AuthError('Access token is invalid or expired.', 401, 'INVALID_ACCESS_TOKEN');
    }

    if (payload.sid) {
      const session = await store.findSessionById(payload.sid);
      if (!session || session.revokedAt) {
        throw new AuthError('Session has been revoked.', 401, 'SESSION_REVOKED');
      }
    }

    const user = await store.findUserById(payload.sub);
    if (!user) {
      throw new AuthError('User account not found.', 401, 'USER_NOT_FOUND');
    }

    return {
      user: sanitizeUser(user),
      authType: 'jwt',
      scopes: ['*'],
      tokenId: null,
      sessionId: payload.sid || null
    };
  }

  return {
    resend,
    register,
    login,
    refreshSession,
    logout,
    createPersonalToken,
    authenticateBearer
  };
}
