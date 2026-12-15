import { checkoutTarget } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge checkout` command.
 *
 * @param {import('commander').Command} program
 */
export function registerCheckoutCommand(program) {
  program
    .command('checkout')
    .description('Switch branches, create and switch (-b), or inspect a commit (detached HEAD)')
    .argument('<target>', 'Branch name, tag name, or commit hash/prefix')
    .argument('[startPoint]', 'Base revision when creating a new branch with -b', 'HEAD')
    .option('-b, --branch', 'Create the branch before switching to it', false)
    .option('-f, --force', 'Force checkout, discarding conflicting local modifications', false)
    .action(async (target, startPoint, options) => {
      const globalOpts = program.opts();
      try {
        const res = await checkoutTarget(process.cwd(), target, {
          create: Boolean(options.branch),
          startPoint,
          force: Boolean(options.force)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        if (res.mode === 'branch') {
          const action = res.created ? 'Switched to a new branch' : 'Switched to branch';
          process.stdout.write(
            `${action} '${colorize(res.branch, 'cyan', useColor)}' (${colorize(res.shortHash, 'yellow', useColor)})\n`
          );
        } else {
          process.stdout.write(
            `${colorize('Note:', 'yellow', useColor)} HEAD is now detached at ${colorize(res.shortHash, 'yellow', useColor)}\n`
          );
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
