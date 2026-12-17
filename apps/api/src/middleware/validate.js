export class ValidationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
    this.code = 'VALIDATION_ERROR';
    this.details = details;
  }
}

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,37}[a-z0-9])?$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function validateRegisterInput(body) {
  const errors = [];
  const username = String(body?.username || '').trim();
  const email = String(body?.email || '').trim();
  const password = String(body?.password || '');
  const displayName = String(body?.displayName || username).trim();

  if (!USERNAME_RE.test(username)) {
    errors.push('username must be 3-39 alphanumeric/hyphen characters');
  }
  if (!EMAIL_RE.test(email) || email.length > 254 || /[,;<>"]/.test(email)) {
    errors.push('email must be a valid email address');
  }
  if (password.length < 8) {
    errors.push('password must be at least 8 characters');
  }

  if (errors.length > 0) {
    throw new ValidationError(`Invalid registration input: ${errors.join('; ')}`, errors);
  }
  return { username, email, password, displayName };
}

export function validateRepoInput(body) {
  const errors = [];
  const name = String(body?.name || '').trim();
  const visibility = body?.visibility || 'public';
  const description = String(body?.description || '').trim();
  const defaultBranch = String(body?.defaultBranch || 'main').trim();

  if (!REPO_NAME_RE.test(name) || name === '.' || name === '..') {
    errors.push('repository name must be 1-100 safe characters');
  }
  if (visibility !== 'public' && visibility !== 'private') {
    errors.push('visibility must be "public" or "private"');
  }
  if (description.length > 500) {
    errors.push('description cannot exceed 500 characters');
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(defaultBranch)) {
    errors.push('defaultBranch contains invalid characters');
  }

  if (errors.length > 0) {
    throw new ValidationError(`Invalid repository payload: ${errors.join('; ')}`, errors);
  }

  return {
    name,
    visibility,
    description,
    defaultBranch,
    topics: Array.isArray(body?.topics)
      ? body.topics.map((t) => String(t).trim()).filter(Boolean).slice(0, 10)
      : []
  };
}
