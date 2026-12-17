import { getRepositoryStatus } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge status` command.
 *
 * @param {import('commander').Command} program
 */
export function registerStatusCommand(program) {
  program
    .command('status')
    .description('Show working tree, staging index, and branch status')
    .option('--ignored', 'Include files matched by .forgeignore', false)
    .action(async (options) => {
      const globalOpts = program.opts();
      try {
        const status = await getRepositoryStatus(process.cwd(), {
          includeIgnored: Boolean(options.ignored)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...status }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();

        if (status.detached) {
          process.stdout.write(
            `HEAD detached at ${colorize(status.headHash.slice(0, 7), 'yellow', useColor)}\n`
          );
        } else {
          process.stdout.write(
            `On branch ${colorize(status.branch || 'unknown', 'cyan', useColor)}\n`
          );
        }

        if (status.unborn) {
          process.stdout.write(colorize('No commits yet\n', 'dim', useColor));
        }

        if (status.staged.length > 0) {
          process.stdout.write('\nChanges to be committed:\n');
          for (const item of status.staged) {
            process.stdout.write(
              `  ${colorize(`${item.status}:`, 'green', useColor).padEnd(useColor ? 20 : 11)} ${item.path}\n`
            );
          }
        }

        if (status.unstaged.length > 0) {
          process.stdout.write('\nChanges not staged for commit:\n');
          for (const item of status.unstaged) {
            process.stdout.write(
              `  ${colorize(`${item.status}:`, 'yellow', useColor).padEnd(useColor ? 20 : 11)} ${item.path}\n`
            );
          }
        }

        if (status.untracked.length > 0) {
          process.stdout.write('\nUntracked files:\n');
          process.stdout.write(
            colorize('  (use "forge add <file>..." to include in what will be committed)\n', 'dim', useColor)
          );
          for (const filePath of status.untracked) {
            process.stdout.write(`  ${colorize(filePath, 'red', useColor)}\n`);
          }
        }

        if (options.ignored && status.ignored.length > 0) {
          process.stdout.write('\nIgnored files:\n');
          for (const filePath of status.ignored) {
            process.stdout.write(`  ${colorize(filePath, 'dim', useColor)}\n`);
          }
        }

        if (status.clean) {
          process.stdout.write('\nnothing to commit, working tree clean\n');
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
