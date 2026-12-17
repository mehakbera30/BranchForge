import { EXIT_CODES } from './constants.js';

/**
 * Base operational error for BranchForge with structured error codes,
 * deterministic CLI exit codes, and actionable recovery hints.
 */
export class BranchForgeError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {string} [options.code]
   * @param {number} [options.exitCode]
   * @param {number} [options.statusCode]
   * @param {string} [options.hint]
   * @param {Error} [options.cause]
   */
  constructor(
    message,
    { code = 'FORGE_ERROR', exitCode = EXIT_CODES.GENERAL_ERROR, statusCode, hint = '', cause } = {}
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'BranchForgeError';
    this.code = code;
    this.exitCode = exitCode;
    if (statusCode !== undefined) this.statusCode = statusCode;
    this.hint = hint;
  }
}

export class NotARepositoryError extends BranchForgeError {
  constructor(searchPath) {
    super(`Not a BranchForge repository (or any parent up to root): ${searchPath}`, {
      code: 'NOT_A_REPOSITORY',
      exitCode: EXIT_CODES.NOT_A_REPOSITORY,
      hint: 'Run "forge init" in your project root to initialize a new repository.'
    });
    this.name = 'NotARepositoryError';
  }
}

export class CorruptObjectError extends BranchForgeError {
  constructor(hash, reason) {
    super(`Object ${hash} failed integrity verification: ${reason}`, {
      code: 'CORRUPT_OBJECT',
      exitCode: EXIT_CODES.CORRUPT_OBJECT,
      hint: 'Verify disk health or restore the missing/corrupt object from a remote or backup.'
    });
    this.name = 'CorruptObjectError';
    this.hash = hash;
  }
}

export class LockError extends BranchForgeError {
  constructor(lockPath, reason) {
    super(`Unable to acquire lock at ${lockPath}: ${reason}`, {
      code: 'LOCK_ERROR',
      exitCode: EXIT_CODES.LOCK_ERROR,
      hint: 'Ensure no other forge process is running. If a previous command crashed, inspect and remove the stale .lock file.'
    });
    this.name = 'LockError';
    this.lockPath = lockPath;
  }
}
