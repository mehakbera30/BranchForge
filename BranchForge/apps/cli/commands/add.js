import { stagePaths } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge add <paths...>` command.
 *
 * @param {import('commander').Command} program
 */
export function registerAddCommand(program) {
  program
    .command('add')
    .description('Stage files and deletions into the index for the next commit')
    .argument('<paths...>', 'File or directory paths to stage (use "." for all)')
    .action(async (paths) => {
      const globalOpts = program.opts();
      try {
        const result = await stagePaths(process.cwd(), paths);

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        const details = [
          `${result.newObjects} new objects`,
          `${result.reusedObjects} reused`
        ];
        if (result.removedFromIndex > 0) {
          details.push(`${result.removedFromIndex} removed`);
        }

        process.stdout.write(
          `${colorize(`${result.filesStaged} file${result.filesStaged === 1 ? '' : 's'} staged`, 'green', useColor)}, ${details.join(', ')}\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
