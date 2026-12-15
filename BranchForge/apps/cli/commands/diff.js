import { getWorkingDiff } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { printFileDiffs } from '../utils/diffPrinter.js';
import { reportError } from '../utils/format.js';

/**
 * Register the `forge diff` command.
 *
 * @param {import('commander').Command} program
 */
export function registerDiffCommand(program) {
  program
    .command('diff')
    .description('Show changes between index and working tree, or HEAD and index (--staged)')
    .argument('[paths...]', 'Optional path filters')
    .option('--staged', 'Compare staged index against HEAD', false)
    .option('--algorithm <name>', 'Diff algorithm to use: myers or lcs', 'myers')
    .option('--split', 'Render side-by-side split view', false)
    .option('-U, --context <lines>', 'Number of unchanged context lines', '3')
    .action(async (paths, options) => {
      const globalOpts = program.opts();
      try {
        const contextLines = Math.max(0, Number.parseInt(options.context, 10) || 3);
        const result = await getWorkingDiff(process.cwd(), {
          staged: Boolean(options.staged),
          paths,
          algorithm: options.algorithm === 'lcs' ? 'lcs' : 'myers',
          contextLines
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (result.files.length === 0) {
          process.stdout.write('No differences.\n');
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        printFileDiffs(result.files, { split: Boolean(options.split) });
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
