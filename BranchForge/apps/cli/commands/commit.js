import { createCommit } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge commit` command.
 *
 * @param {import('commander').Command} program
 */
export function registerCommitCommand(program) {
  program
    .command('commit')
    .description('Record staged snapshot as a new commit in the repository DAG')
    .requiredOption('-m, --message <message>', 'Commit message describing the snapshot')
    .option('-a, --author <author>', 'Override commit author (e.g. "Name <email>")')
    .option('--allow-empty', 'Allow creating a commit with the same tree as HEAD', false)
    .action(async (options) => {
      const globalOpts = program.opts();
      try {
        const result = await createCommit(process.cwd(), {
          message: options.message,
          author: options.author,
          allowEmpty: Boolean(options.allowEmpty)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        const branchLabel = result.detached ? 'detached HEAD' : result.branch;
        const firstLine = result.message.split('\n')[0];

        process.stdout.write(
          `[${colorize(branchLabel, 'cyan', useColor)} ${colorize(result.shortHash, 'yellow', useColor)}] ${firstLine}\n`
        );
        process.stdout.write(
          ` ${result.summary.totalFiles} tracked file(s): +${result.summary.added} added, ~${result.summary.modified} modified, -${result.summary.deleted} deleted\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
