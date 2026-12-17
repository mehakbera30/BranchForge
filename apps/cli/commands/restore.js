import { restorePaths } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge restore <paths...>` command.
 *
 * @param {import('commander').Command} program
 */
export function registerRestoreCommand(program) {
  program
    .command('restore')
    .description('Restore working tree files from index, or unstage index changes (--staged)')
    .argument('<paths...>', 'File or directory paths to restore')
    .option('--staged', 'Restore staging index entries back to HEAD', false)
    .action(async (paths, options) => {
      const globalOpts = program.opts();
      try {
        const result = await restorePaths(process.cwd(), paths, {
          staged: Boolean(options.staged)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        const total = result.restored.length + result.unstagedRemoved.length;
        const targetDesc = options.staged ? 'staging index' : 'working tree';
        process.stdout.write(
          `${colorize(`Restored ${total} path(s)`, 'green', useColor)} in ${targetDesc}\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
