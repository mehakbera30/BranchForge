const SENSITIVE_PATH_RE = /(?:^|\/)(?:\.env(?:\..*)?|.*secret.*|.*credential.*|.*private.*key.*|id_rsa.*|.*\.pem|.*\.p12)$/i;
const SECRET_VALUE_RE = /(bf_pat_[a-zA-Z0-9]+|Bearer\s+[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|password\s*[:=]\s*\S+)/gi;

/**
 * Redact embedded tokens, passwords, and JWTs from freeform text.
 *
 * @param {string} text
 * @returns {string}
 */
export function redactSecrets(text) {
  if (typeof text !== 'string') return '';
  return text.replace(SECRET_VALUE_RE, '[REDACTED]');
}

/**
 * Sanitize a repository path before transmitting or logging telemetry.
 * Sensitive paths (e.g. `.env`, keys, credentials) are masked unless explicit
 * consent is provided (and even then secrets inside values stay redacted).
 *
 * @param {string} filePath
 * @param {{ consentSensitivePaths?: boolean }} [options]
 * @returns {string}
 */
export function sanitizePath(filePath, { consentSensitivePaths = false } = {}) {
  const normalized = String(filePath || '').replaceAll('\\', '/');
  if (!consentSensitivePaths && SENSITIVE_PATH_RE.test(normalized)) {
    return '[REDACTED_SENSITIVE_PATH]';
  }
  return normalized;
}

/**
 * Sanitize a stage event payload to guarantee secrets and unconsented file
 * contents never leave the local engine.
 *
 * @param {object} event
 * @param {{ consentIncludeContent?: boolean, consentSensitivePaths?: boolean }} [options]
 */
export function sanitizeEventPayload(
  event,
  { consentIncludeContent = false, consentSensitivePaths = false } = {}
) {
  const copy = { ...event };
  if (copy.detail) copy.detail = redactSecrets(copy.detail);
  if (copy.explanation) copy.explanation = redactSecrets(copy.explanation);

  if (Array.isArray(copy.paths)) {
    copy.paths = copy.paths.map((p) => sanitizePath(p, { consentSensitivePaths }));
  }

  if (Array.isArray(copy.nodes)) {
    copy.nodes = copy.nodes.map((n) => ({
      ...n,
      label: n.label ? sanitizePath(redactSecrets(n.label), { consentSensitivePaths }) : n.label,
      preview: consentIncludeContent && n.preview ? redactSecrets(n.preview) : undefined
    }));
  }

  if (!consentIncludeContent) {
    delete copy.contentPreview;
  } else if (copy.contentPreview) {
    copy.contentPreview = redactSecrets(copy.contentPreview);
  }

  return copy;
}
