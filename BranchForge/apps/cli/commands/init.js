import { initRepository } from '@branchforge/core';
import { DEFAULT_BRANCH, EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge init` command.
 *
 * @param {import('commander').Command} program
 */
export function registerInitCommand(program) {
  program
    .command('init')
    .description('Initialize a new local BranchForge repository (.forge/)')
    .argument('[directory]', 'Target directory to initialize', '.')
    .option('-b, --branch <name>', 'Name for the initial default branch', DEFAULT_BRANCH)
    .action(async (directory, options) => {
      const globalOpts = program.opts();
      try {
        const result = await initRepository(directory, { defaultBranch: options.branch });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        const verb = result.reinitialized ? 'Reinitialized existing' : 'Initialized empty';
        process.stdout.write(
          `${colorize(verb, 'green', useColor)} BranchForge repository in ${colorize(result.forgeDir, 'cyan', useColor)}\n`
        );
        process.stdout.write(`Default branch: ${colorize(result.branch, 'bold', useColor)}\n`);
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
