import { showCommit } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { printFileDiffs } from '../utils/diffPrinter.js';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge show <commit>` command.
 *
 * @param {import('commander').Command} program
 */
export function registerShowCommand(program) {
  program
    .command('show')
    .description('Show commit metadata and diff introduced by a commit')
    .argument('[commit]', 'Commit hash, prefix, branch, or tag', 'HEAD')
    .option('--algorithm <name>', 'Diff algorithm to use: myers or lcs', 'myers')
    .option('--split', 'Render side-by-side split view', false)
    .action(async (commitRef, options) => {
      const globalOpts = program.opts();
      try {
        const result = await showCommit(process.cwd(), commitRef, {
          algorithm: options.algorithm === 'lcs' ? 'lcs' : 'myers'
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(`${colorize(`commit ${result.hash}`, 'yellow', useColor)}\n`);
        if (result.parents.length > 1) {
          process.stdout.write(`Merge:  ${result.parents.map((p) => p.slice(0, 7)).join(' ')}\n`);
        }
        process.stdout.write(`Author: ${result.author}\n`);
        process.stdout.write(`Date:   ${result.timestamp}\n\n`);
        for (const line of result.message.split('\n')) {
          process.stdout.write(`    ${line}\n`);
        }
        process.stdout.write('\n');
        process.stdout.write(
          `${result.summary.filesChanged} file(s) changed, +${result.summary.additions} insertions, -${result.summary.deletions} deletions\n\n`
        );

        printFileDiffs(result.files, { split: Boolean(options.split) });
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
