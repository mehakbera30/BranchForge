import rateLimit from 'express-rate-limit';

export function createRateLimiters({ authMax = 30, apiMax = 300, windowMs = 15 * 60 * 1000 } = {}) {
  const authLimiter = rateLimit({
    windowMs,
    max: authMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please wait and try again.'
    }
  });

  const apiLimiter = rateLimit({
    windowMs,
    max: apiMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please slow down.'
    }
  });

  return { authLimiter, apiLimiter };
}
