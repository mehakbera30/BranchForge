import { Writable } from 'node:stream';
import readline from 'node:readline/promises';
import { loginRemote, logoutRemote } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

async function promptPassword() {
  // Suppress all readline redraws, including pasted text and cursor edits.
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const cancel = new AbortController();
  rl.once('SIGINT', () => cancel.abort());
  rl.once('close', () => cancel.abort());
  process.stderr.write('Password (hidden): ');
  try {
    return await rl.question('', { signal: cancel.signal });
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}

async function promptInput(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export function registerAuthCommands(program) {
  program
    .command('login')
    .description('Authenticate the CLI with a BranchForge hosting server')
    .option('--url <url>', 'Server origin URL', 'http://localhost:4000')
    .option('-u, --username <identifier>', 'Username or email')
    .option('-p, --password <password>', 'Account password')
    .option('--token <pat>', 'Authenticate directly with a personal access token (bf_pat_...)')
    .action(async (options) => {
      const globalOpts = program.opts();
      try {
        let identifier = options.username;
        let password = options.password;

        if (!options.token) {
          if (!identifier && process.stdin.isTTY) {
            identifier = await promptInput('Username or email: ');
          }
          if (!password && process.stdin.isTTY) {
            password = await promptPassword();
          }
        }

        const res = await loginRemote({
          originUrl: options.url,
          identifier,
          password,
          token: options.token
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(
          `${colorize('Logged in', 'green', useColor)} to ${colorize(res.origin, 'cyan', useColor)} as ${colorize(res.username, 'bold', useColor)}\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  program
    .command('logout')
    .description('Remove saved CLI credentials for a BranchForge server')
    .option('--url <url>', 'Server origin URL', 'http://localhost:4000')
    .action(async (options) => {
      const globalOpts = program.opts();
      try {
        const res = await logoutRemote({ originUrl: options.url });
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
        } else {
          const msg = res.loggedOut
            ? `Logged out from ${res.origin}${res.username ? ` (${res.username})` : ''}`
            : `No saved credentials found for ${res.origin}`;
          process.stdout.write(`${msg}\n`);
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
