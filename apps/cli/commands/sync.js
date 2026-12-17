import { cloneRemote, fetchRemote, pullRemote, pushRemote } from '@branchforge/core';
import { formatTransferBytes } from '@branchforge/sync-protocol';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

function createProgressPrinter(jsonMode) {
  if (jsonMode) return undefined;
  return ({ phase, transferred, total, bytes, totalBytes, percent, resumed }) => {
    const pct = percent !== undefined ? ` ${percent}%` : '';
    const bytesLabel = totalBytes
      ? `${formatTransferBytes(bytes)} / ${formatTransferBytes(totalBytes)}`
      : formatTransferBytes(bytes);
    const resumeTag = resumed ? ' (resumed)' : '';
    process.stdout.write(
      `  [${phase}]${resumeTag} ${transferred}/${total} objects (${bytesLabel}${pct})\n`
    );
  };
}

export function registerSyncCommands(program) {
  program
    .command('push')
    .description('Push local commits incrementally to a remote repository')
    .argument('[remote]', 'Remote name', 'origin')
    .argument('[branch]', 'Branch name (defaults to current branch)')
    .option('-f, --force', 'Allow non-fast-forward updates on unprotected branches', false)
    .action(async (remote, branch, options) => {
      const globalOpts = program.opts();
      try {
        const res = await pushRemote(process.cwd(), remote, branch || null, {
          force: Boolean(options.force),
          onProgress: createProgressPrinter(globalOpts.json)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        const oldShort = res.oldHash ? res.oldHash.slice(0, 7) : '0000000';
        const resumeNote = res.resumed ? ' [resumed]' : '';
        process.stdout.write(
          `${colorize('Pushed', 'green', useColor)}${resumeNote} ${res.remote}/${res.branch}: ${oldShort} -> ${colorize(res.newHash.slice(0, 7), 'yellow', useColor)} ` +
            `(${res.objectsTransferred} transferred, ${res.reusedObjects} reused, Transferred: ${formatTransferBytes(res.bytesTransferred)}, ${res.durationMs} ms)\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  program
    .command('fetch')
    .description('Download remote references and missing objects without modifying working files')
    .argument('[remote]', 'Remote name', 'origin')
    .action(async (remote) => {
      const globalOpts = program.opts();
      try {
        const res = await fetchRemote(process.cwd(), remote, {
          onProgress: createProgressPrinter(globalOpts.json)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(
          `${colorize('Fetched', 'green', useColor)} from ${res.remote}: ${res.refsUpdated.length} ref(s), ${res.objectsFetched} object(s), ${res.bytesTransferred} bytes (${res.durationMs} ms)\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  program
    .command('pull')
    .description('Fetch from remote and merge updates into the current branch')
    .argument('[remote]', 'Remote name', 'origin')
    .argument('[branch]', 'Remote branch name (defaults to current branch)')
    .action(async (remote, branch) => {
      const globalOpts = program.opts();
      try {
        const res = await pullRemote(process.cwd(), remote, branch || null, {
          onProgress: createProgressPrinter(globalOpts.json)
        });

        if (globalOpts.json) {
          process.stdout.write(
            `${JSON.stringify({ ok: res.merge.status !== 'conflict', ...res }, null, 2)}\n`
          );
          process.exitCode =
            res.merge.status === 'conflict' ? EXIT_CODES.GENERAL_ERROR : EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(
          `Fetched ${res.fetch.objectsFetched} object(s); merge status: ${colorize(res.merge.status, res.merge.status === 'conflict' ? 'red' : 'green', useColor)}\n`
        );
        process.exitCode =
          res.merge.status === 'conflict' ? EXIT_CODES.GENERAL_ERROR : EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });

  program
    .command('clone')
    .description('Clone a remote BranchForge repository into a local directory')
    .argument('<url>', 'Remote repository URL')
    .argument('[directory]', 'Destination directory')
    .action(async (url, directory) => {
      const globalOpts = program.opts();
      try {
        const res = await cloneRemote(url, directory || null, {
          onProgress: createProgressPrinter(globalOpts.json)
        });

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(
          `${colorize('Cloned', 'green', useColor)} ${colorize(res.url, 'cyan', useColor)} into ${res.repoRoot} ` +
            `(branch ${res.defaultBranch}, ${res.fetch.objectsFetched} objects)\n`
        );
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
