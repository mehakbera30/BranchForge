import { BranchForgeError, EXIT_CODES } from '@branchforge/shared';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m'
};

/**
 * Determine whether ANSI colors should be emitted on stdout.
 */
export function supportsColor(stream = process.stdout) {
  if (process.env.NO_COLOR !== undefined || process.env.FORGE_COLOR === 'never') {
    return false;
  }
  if (process.env.FORGE_COLOR === 'always') {
    return true;
  }
  return Boolean(stream && stream.isTTY);
}

/**
 * Wrap text in an ANSI color code when color is enabled.
 */
export function colorize(text, colorName, enabled = supportsColor()) {
  if (!enabled || !ANSI[colorName]) return text;
  return `${ANSI[colorName]}${text}${ANSI.reset}`;
}

/**
 * Print a structured or human-readable error and return the appropriate exit code.
 *
 * @param {unknown} error
 * @param {{ json?: boolean }} [options]
 * @returns {number}
 */
export function reportError(error, { json = false } = {}) {
  const isForgeErr = error instanceof BranchForgeError;
  const exitCode = isForgeErr ? error.exitCode : EXIT_CODES.GENERAL_ERROR;
  const code = isForgeErr ? error.code : 'UNEXPECTED_ERROR';
  const message = error instanceof Error ? error.message : String(error);
  const hint = isForgeErr ? error.hint : '';

  if (json) {
    process.stderr.write(`${JSON.stringify({ ok: false, code, message, hint }, null, 2)}\n`);
    return exitCode;
  }

  const useColor = supportsColor(process.stderr);
  process.stderr.write(`${colorize(`error[${code}]:`, 'red', useColor)} ${message}\n`);
  if (hint) {
    process.stderr.write(`${colorize('hint:', 'cyan', useColor)} ${hint}\n`);
  }
  return exitCode;
}
