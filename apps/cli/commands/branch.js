import {
  compareBranches,
  createBranch,
  deleteBranch,
  listBranches,
  renameBranch
} from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge branch` command.
 *
 * @param {import('commander').Command} program
 */
export function registerBranchCommand(program) {
  program
    .command('branch')
    .description('List, create, rename, compare, or delete local branches')
    .argument('[name]', 'Branch name to create (or old name with -m / base with --compare)')
    .argument('[target]', 'Start point commit/branch, new name with -m, or target with --compare')
    .option('-d, --delete', 'Safely delete a merged branch', false)
    .option('-D, --force-delete', 'Force delete a branch even if unmerged', false)
    .option('-m, --move', 'Rename a branch (<old> <new>)', false)
    .option('--compare', 'Compare two branches (<base> <target>)', false)
    .action(async (name, target, options) => {
      const globalOpts = program.opts();
      const useColor = supportsColor();

      try {
        if (options.compare) {
          if (!name || !target) {
            throw new Error('Usage: forge branch --compare <base> <target>');
          }
          const diff = await compareBranches(process.cwd(), name, target);
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...diff }, null, 2)}\n`);
            process.exitCode = EXIT_CODES.SUCCESS;
            return;
          }
          process.stdout.write(
            `${colorize(diff.baseRef, 'cyan', useColor)} (${diff.baseHash.slice(0, 7)}) .. ${colorize(diff.targetRef, 'cyan', useColor)} (${diff.targetHash.slice(0, 7)})\n`
          );
          process.stdout.write(
            `Common ancestor: ${diff.mergeBase ? diff.mergeBase.slice(0, 7) : 'none'}\n`
          );
          process.stdout.write(
            `Ahead: ${diff.ahead} | Behind: ${diff.behind} | Fast-forward: ${diff.fastForwardPossible ? 'yes' : 'no'}\n`
          );
          for (const f of diff.files.added) process.stdout.write(`  ${colorize('A', 'green', useColor)} ${f}\n`);
          for (const f of diff.files.modified) process.stdout.write(`  ${colorize('M', 'yellow', useColor)} ${f}\n`);
          for (const f of diff.files.deleted) process.stdout.write(`  ${colorize('D', 'red', useColor)} ${f}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (options.move) {
          if (!name || !target) {
            throw new Error('Usage: forge branch -m <old-name> <new-name>');
          }
          const res = await renameBranch(process.cwd(), name, target);
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `Renamed branch ${colorize(res.oldName, 'yellow', useColor)} -> ${colorize(res.newName, 'green', useColor)}\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (options.delete || options.forceDelete) {
          if (!name) {
            throw new Error('Usage: forge branch -d <branch-name>');
          }
          const res = await deleteBranch(process.cwd(), name, {
            force: Boolean(options.forceDelete)
          });
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `Deleted branch ${colorize(res.deleted, 'red', useColor)} (was ${res.shortHash})\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (name) {
          const res = await createBranch(process.cwd(), name, target || 'HEAD');
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `Created branch ${colorize(res.name, 'green', useColor)} at ${colorize(res.shortHash, 'yellow', useColor)}\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        // Default: list branches
        const list = await listBranches(process.cwd());
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...list }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (list.detached && list.headHash) {
          process.stdout.write(
            `${colorize('*', 'yellow', useColor)} ${colorize(`(HEAD detached at ${list.headHash.slice(0, 7)})`, 'yellow', useColor)}\n`
          );
        }

        if (list.branches.length === 0 && !list.detached) {
          process.stdout.write(
            `No committed branches yet (HEAD -> ${list.headBranch || 'main'}).\n`
          );
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        for (const branch of list.branches) {
          const marker = branch.current ? colorize('*', 'green', useColor) : ' ';
          const label = branch.current
            ? colorize(branch.name, 'green', useColor)
            : branch.name;
          process.stdout.write(
            `${marker} ${label}  ${colorize(branch.shortHash, 'dim', useColor)} ${branch.subject}\n`
          );
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
