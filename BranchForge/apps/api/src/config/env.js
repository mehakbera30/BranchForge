import path from 'node:path';

const WEAK_SECRET_PATTERNS = new Set([
  'dev-branchforge-access-secret-change-in-prod',
  'dev-branchforge-refresh-secret-change-in-prod',
  'replace-with-strong-local-secret',
  'replace-with-strong-refresh-secret',
  'branchforge-local-dev-access-secret-change-in-prod',
  'branchforge-local-dev-refresh-secret-change-in-prod',
  'changeme',
  'secret'
]);

function parsePositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid environment configuration: ${name} must be a positive integer.`);
  }
  return parsed;
}

/**
 * Resolve runtime configuration for the BranchForge API server.
 */
export function loadApiConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  const corsRaw = env.CORS_ORIGIN ?? (isProd ? '' : 'http://localhost:5173');
  const corsOrigins = corsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port: parsePositiveInt(env.PORT, 4000, 'PORT'),
    nodeEnv,
    emailVerification: isProd || env.EMAIL_VERIFICATION === 'true',
    smtpHost: env.SMTP_HOST,
    smtpPort: parsePositiveInt(env.SMTP_PORT, 587, 'SMTP_PORT'),
    smtpSecure: env.SMTP_SECURE === 'true',
    smtpUser: env.SMTP_USER,
    smtpPass: env.SMTP_PASS,
    smtpFrom: env.SMTP_FROM || env.SMTP_USER,
    isProduction: isProd,
    mongoUri: env.MONGODB_URI || (isProd ? '' : 'mongodb://127.0.0.1:27017/branchforge'),
    jwtAccessSecret:
      env.JWT_ACCESS_SECRET ||
      (isProd ? '' : 'dev-branchforge-access-secret-change-in-prod'),
    jwtRefreshSecret:
      env.JWT_REFRESH_SECRET ||
      (isProd ? '' : 'dev-branchforge-refresh-secret-change-in-prod'),
    accessTokenTtl: env.ACCESS_TOKEN_TTL || '15m',
    refreshTokenTtlDays: parsePositiveInt(env.REFRESH_TOKEN_TTL_DAYS, 7, 'REFRESH_TOKEN_TTL_DAYS'),
    storageRoot: path.resolve(
      env.FORGE_STORAGE_ROOT || path.join(process.cwd(), '.branchforge-storage')
    ),
    maxObjectBytes: parsePositiveInt(env.MAX_OBJECT_BYTES, 10 * 1024 * 1024, 'MAX_OBJECT_BYTES'),
    maxRepoBytes: parsePositiveInt(env.MAX_REPO_BYTES, 250 * 1024 * 1024, 'MAX_REPO_BYTES'),
    corsOrigin: corsOrigins.length <= 1 ? corsOrigins[0] || '' : corsOrigins,
    corsOrigins,
    cookieSecure: env.COOKIE_SECURE === 'true' || (isProd && env.COOKIE_SECURE !== 'false'),
    cookieSameSite: env.COOKIE_SAMESITE || (isProd ? 'strict' : 'lax'),
    logLevel: env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info')
  };
}

/**
 * Strictly validate required production secrets and origins prior to listening.
 * Prevents production startup with missing, short, or placeholder credentials.
 *
 * @param {ReturnType<typeof loadApiConfig>} config
 */
export function validateApiConfig(config) {
  const errors = [];

  if (config.nodeEnv === 'production') {
    if (!config.mongoUri) {
      errors.push('MONGODB_URI is required in production.');
    }
    if (!config.jwtAccessSecret || config.jwtAccessSecret.length < 32) {
      errors.push('JWT_ACCESS_SECRET must be at least 32 characters in production.');
    } else if (WEAK_SECRET_PATTERNS.has(config.jwtAccessSecret)) {
      errors.push('JWT_ACCESS_SECRET cannot use a default or placeholder value in production.');
    }
    if (!config.jwtRefreshSecret || config.jwtRefreshSecret.length < 32) {
      errors.push('JWT_REFRESH_SECRET must be at least 32 characters in production.');
    } else if (WEAK_SECRET_PATTERNS.has(config.jwtRefreshSecret)) {
      errors.push('JWT_REFRESH_SECRET cannot use a default or placeholder value in production.');
    }
    if (config.jwtAccessSecret && config.jwtAccessSecret === config.jwtRefreshSecret) {
      errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.');
    }
    if (!config.corsOrigins || config.corsOrigins.length === 0 || config.corsOrigins.includes('*')) {
      errors.push('CORS_ORIGIN must specify explicit allowed origin(s) in production (not "*").');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Configuration validation failed:\n  - ${errors.join('\n  - ')}`);
  }

  return config;
}
