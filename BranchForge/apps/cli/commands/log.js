import { getCommitLog } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge log` command.
 *
 * @param {import('commander').Command} program
 */
export function registerLogCommand(program) {
  program
    .command('log')
    .description('Show commit history reachable from HEAD or a target revision')
    .argument('[revision]', 'Starting branch, tag, or commit hash', 'HEAD')
    .option('-n, --limit <count>', 'Maximum number of commits to display', '50')
    .option('--graph', 'Draw an ASCII commit DAG alongside the history', false)
    .action(async (revision, options) => {
      const globalOpts = program.opts();
      try {
        const limit = Math.max(1, Number.parseInt(options.limit, 10) || 50);
        const result = await getCommitLog(process.cwd(), { rev: revision, limit });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (result.unborn || result.commits.length === 0) {
          process.stdout.write('No commits yet.\n');
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        for (const commit of result.commits) {
          const refBadge =
            commit.refs.length > 0
              ? ` ${colorize(`(${commit.refs.join(', ')})`, 'green', useColor)}`
              : '';
          const firstLine = commit.message.split('\n')[0];

          if (options.graph) {
            process.stdout.write(
              `${colorize(commit.graphPrefix, 'cyan', useColor)} ${colorize(commit.shortHash, 'yellow', useColor)}${refBadge} ${firstLine}\n`
            );
          } else {
            process.stdout.write(
              `${colorize('commit', 'yellow', useColor)} ${colorize(commit.hash, 'yellow', useColor)}${refBadge}\n`
            );
            if (commit.parents.length > 1) {
              process.stdout.write(
                `Merge:  ${commit.parents.map((p) => p.slice(0, 7)).join(' ')}\n`
              );
            }
            process.stdout.write(`Author: ${commit.author}\n`);
            process.stdout.write(`Date:   ${commit.timestamp}\n\n`);
            for (const line of commit.message.split('\n')) {
              process.stdout.write(`    ${line}\n`);
            }
            process.stdout.write('\n');
          }
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
