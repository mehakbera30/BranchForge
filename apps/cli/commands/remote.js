import { addRemote, listRemotes, removeRemote } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

export function registerRemoteCommand(program) {
  const remoteCmd = program
    .command('remote')
    .description('Manage remote repositories configured for this workspace')
    .option('-v, --verbose', 'Show remote URLs', false)
    .action(async () => {
      const globalOpts = program.opts();
      try {
        const res = await listRemotes(process.cwd());
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }
        for (const r of res.remotes) {
          process.stdout.write(`${r.name}\t${r.url}\n`);
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  remoteCmd
    .command('add')
    .description('Add a new named remote repository')
    .argument('<name>', 'Remote name (e.g. origin)')
    .argument('<url>', 'Remote repository URL')
    .action(async (name, url) => {
      const globalOpts = program.opts();
      try {
        const res = await addRemote(process.cwd(), name, url);
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
        } else {
          const useColor = supportsColor();
          process.stdout.write(
            `Added remote ${colorize(res.name, 'green', useColor)} -> ${colorize(res.url, 'cyan', useColor)}\n`
          );
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  remoteCmd
    .command('remove')
    .description('Remove a configured remote')
    .argument('<name>', 'Remote name')
    .action(async (name) => {
      const globalOpts = program.opts();
      try {
        const res = await removeRemote(process.cwd(), name);
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
        } else {
          process.stdout.write(`Removed remote ${res.removed}\n`);
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
