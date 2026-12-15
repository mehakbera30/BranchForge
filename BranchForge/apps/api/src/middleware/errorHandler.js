import { BranchForgeError } from '@branchforge/shared';
import { AuthError } from '../services/authService.js';
import { emitStructuredLog } from './requestLogger.js';
import { ValidationError } from './validate.js';

export function errorHandler(err, req, res, _next) {
  const requestId = req?.id || null;

  if (err.status === 413 || err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, code: 'PAYLOAD_TOO_LARGE', requestId,
      message: 'Upload exceeds the server request limit.',
      hint: 'Reduce the payload. For a large file, move it outside the repository and recreate the affected local commits before pushing.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, code: 'INVALID_JSON', requestId, message: 'Malformed JSON. Check the request and retry.' });
  }

  if (err instanceof AuthError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      message: err.message,
      requestId
    });
    return;
  }

  if (err instanceof ValidationError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      message: err.message,
      details: err.details,
      requestId
    });
    return;
  }

  if (err instanceof BranchForgeError) {
    res.status(400).json({
      ok: false,
      code: err.code,
      message: err.message,
      hint: err.hint,
      requestId
    });
    return;
  }

  if (err && err.code === 11000) {
    res.status(409).json({
      ok: false,
      code: 'DUPLICATE_RESOURCE',
      message: 'Resource already exists.',
      requestId
    });
    return;
  }

  emitStructuredLog(
    'error',
    'http.unhandled_error',
    {
      requestId,
      method: req?.method,
      path: req?.originalUrl,
      error: err?.message || String(err)
    },
    process.env.NODE_ENV === 'test' ? 'silent' : 'info'
  );

  res.status(500).json({
    ok: false,
    code: 'INTERNAL_SERVER_ERROR',
    message: process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message,
    requestId
  });
}
