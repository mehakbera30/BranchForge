import { BranchForgeError } from '@branchforge/shared';
import { AuthError } from '../services/authService.js';
import { ValidationError } from './validate.js';

export function errorHandler(err, _req, res, _next) {
  if (err && (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413)) {
    res.status(413).json({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload exceeds the maximum transfer batch size.',
      hint: 'Split the transfer into smaller batches or use chunked object upload.'
    });
    return;
  }

  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ ok: false, code: err.code, message: err.message });
    return;
  }

  if (err instanceof ValidationError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      message: err.message,
      details: err.details
    });
    return;
  }

  if (err instanceof BranchForgeError) {
    const status =
      err.statusCode ||
      (err.code === 'OBJECT_TOO_LARGE' ||
      err.code === 'PAYLOAD_TOO_LARGE' ||
      err.code === 'STORAGE_QUOTA_EXCEEDED'
        ? 413
        : 400);
    res.status(status).json({ ok: false, code: err.code, message: err.message, hint: err.hint });
    return;
  }

  if (err && err.code === 11000) {
    res.status(409).json({ ok: false, code: 'DUPLICATE_RESOURCE', message: 'Resource already exists.' });
    return;
  }

  res.status(500).json({
    ok: false,
    code: 'INTERNAL_SERVER_ERROR',
    message: process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message
  });
}
