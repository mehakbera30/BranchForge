import crypto from 'node:crypto';

export function emitStructuredLog(level, message, fields = {}, logLevelSetting = 'info') {
  if (logLevelSetting === 'silent') return;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'branchforge-api',
    message,
    ...fields
  };
  const line = `${JSON.stringify(entry)}\n`;
  if (level === 'error') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

export function createRequestLogger(config) {
  return (req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();

    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      emitStructuredLog(
        level,
        'http.request',
        {
          requestId,
          method: req.method,
          path: req.originalUrl || req.url,
          statusCode: res.statusCode,
          durationMs: Number(durationMs.toFixed(2)),
          userId: req.auth?.user?.id || null
        },
        config.logLevel
      );
    });

    next();
  };
}
