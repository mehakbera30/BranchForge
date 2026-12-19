import path from 'node:path';

function flag(key, fallback) {
  const value = process.env[key]?.trim().toLowerCase();
  if (value === undefined) return fallback;
  if (!['true','false'].includes(value)) throw new Error(key + ' must be true or false.');
  return value === 'true';
}

/**
 * Resolve runtime configuration for the BranchForge API server.
 */
export function loadApiConfig() {
  const maxObjectBytes = Number.parseInt(
    process.env.MAX_OBJECT_BYTES || String(10 * 1024 * 1024),
    10
  );
  const defaultMaxRequestBytes = Math.max(
    16 * 1024 * 1024,
    Math.ceil(maxObjectBytes * 1.45) + 1024 * 1024
  );

  return {
    emailVerification: flag('EMAIL_VERIFICATION', false),
   smtp: {
  brevoApiKey: process.env.BREVO_API_KEY?.trim(),
  brevoSenderEmail: process.env.BREVO_SENDER_EMAIL?.trim(),

  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 465),
  secure: flag('SMTP_SECURE', true),
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
  from: process.env.SMTP_FROM
},
    port: Number.parseInt(process.env.PORT || '4000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/branchforge',
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev-branchforge-access-secret-change-in-prod',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-branchforge-refresh-secret-change-in-prod',
    accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
    refreshTokenTtlDays: Number.parseInt(process.env.REFRESH_TOKEN_TTL_DAYS || '7', 10),
    storageRoot: path.resolve(process.env.FORGE_STORAGE_ROOT || path.join(process.cwd(), '.branchforge-storage')),
    maxObjectBytes,
    maxRepoBytes: Number.parseInt(process.env.MAX_REPO_BYTES || String(250 * 1024 * 1024), 10),
    maxBatchBytes: Number.parseInt(process.env.MAX_BATCH_BYTES || String(4 * 1024 * 1024), 10),
    chunkThresholdBytes: Number.parseInt(
      process.env.CHUNK_THRESHOLD_BYTES || String(1024 * 1024),
      10
    ),
    maxChunkBytes: Number.parseInt(process.env.MAX_CHUNK_BYTES || String(2 * 1024 * 1024), 10),
    maxRequestBytes: Number.parseInt(
      process.env.MAX_REQUEST_BYTES || String(defaultMaxRequestBytes),
      10
    ),
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173'
  };
}

export function validateStartup(config) {
  if (config.nodeEnv === 'production') {
    const keys = [
      config.jwtAccessSecret,
      config.jwtRefreshSecret
    ];

    if (
      keys[0] === keys[1] ||
      keys.some(k =>
        !k ||
        k.trim().length < 32 ||
        /^(dev-branchforge|replace-with)|change-in-prod|change[-_]?me/i.test(k)
      )
    ) {
      throw new Error(
        'Set distinct random JWT_ACCESS_SECRET and JWT_REFRESH_SECRET values of at least 32 characters.'
      );
    }
  }

  if (config.emailVerification) {
    const {
      brevoApiKey,
      brevoSenderEmail,
      host,
      port,
      user,
      pass,
      from
    } = config.smtp;

    // Brevo HTTP API
    if (brevoApiKey || brevoSenderEmail) {
      if (
        !brevoApiKey ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brevoSenderEmail || '')
      ) {
        throw new Error(
          'Brevo requires BREVO_API_KEY and a valid BREVO_SENDER_EMAIL.'
        );
      }

      console.log('Email provider: Brevo HTTP API');
      return;
    }

    // SMTP fallback
    if (
      !host ||
      !user ||
      !pass ||
      !from ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new Error(
        'Email verification requires valid Brevo or SMTP configuration.'
      );
    }

    console.log('Email provider: SMTP');
  }
}
