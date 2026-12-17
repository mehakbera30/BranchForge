import { abortMerge, continueMerge, mergeBranch } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge merge` command (`<branch>`, `--abort`, `--continue`).
 *
 * @param {import('commander').Command} program
 */
export function registerMergeCommand(program) {
  program
    .command('merge')
    .description('Merge another branch or revision into the current branch')
    .argument('[branch]', 'Branch or revision to merge')
    .option('--abort', 'Abort an in-progress conflicted merge and restore HEAD', false)
    .option('--continue', 'Complete an in-progress merge after resolving conflicts', false)
    .option('--no-ff', 'Always create a merge commit even when fast-forward is possible')
    .option('--allow-unrelated', 'Allow merging branches with no common ancestor', false)
    .option('-m, --message <message>', 'Custom merge commit message')
    .action(async (branch, options) => {
      const globalOpts = program.opts();
      const useColor = supportsColor();

      try {
        if (options.abort) {
          const res = await abortMerge(process.cwd());
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${colorize('Merge aborted.', 'yellow', useColor)} Working tree restored to ${res.restoredTo}.\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (options.continue) {
          const res = await continueMerge(process.cwd(), { message: options.message });
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${colorize('Merge completed:', 'green', useColor)} commit ${colorize(res.shortHash, 'yellow', useColor)}\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (!branch) {
          throw new Error('Specify a branch to merge, or pass --abort / --continue.');
        }

        const res = await mergeBranch(process.cwd(), branch, {
          noFf: options.ff === false,
          allowUnrelated: Boolean(options.allowUnrelated),
          message: options.message
        });

        if (globalOpts.json) {
          process.stdout.write(
            `${JSON.stringify({ ok: res.status !== 'conflict', ...res }, null, 2)}\n`
          );
          process.exitCode = res.status === 'conflict' ? EXIT_CODES.GENERAL_ERROR : EXIT_CODES.SUCCESS;
          return;
        }

        if (res.status === 'up-to-date') {
          process.stdout.write('Already up to date.\n');
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (res.status === 'fast-forward') {
          process.stdout.write(
            `${colorize('Fast-forward merge', 'green', useColor)}: ${res.previousHash.slice(0, 7)} -> ${colorize(res.shortHash, 'yellow', useColor)}\n`
          );
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (res.status === 'merged') {
          process.stdout.write(
            `${colorize('Merged cleanly:', 'green', useColor)} commit ${colorize(res.shortHash, 'yellow', useColor)}\n`
          );
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        // Conflict state
        process.stdout.write(
          `${colorize(`Automatic merge failed; ${res.conflicts.length} conflict(s) require manual resolution:`, 'red', useColor)}\n`
        );
        for (const c of res.conflicts) {
          process.stdout.write(`  CONFLICT (${c.type}): ${c.path}\n`);
        }
        process.stdout.write(
          '\nFix conflicts, run "forge add <file>", then "forge merge --continue" (or "forge merge --abort").\n'
        );
        process.exitCode = EXIT_CODES.GENERAL_ERROR;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
