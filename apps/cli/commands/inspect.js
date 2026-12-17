import { inspectRepositoryObject } from '@branchforge/core';
import { EXIT_CODES, OBJECT_TYPES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge inspect <hash>` command.
 *
 * @param {import('commander').Command} program
 */
export function registerInspectCommand(program) {
  program
    .command('inspect')
    .description('Inspect and verify any stored object (blob, tree, commit, tag) by hash or prefix')
    .argument('<hash>', 'Full SHA-256 hash or unambiguous prefix (min 4 hex chars)')
    .option('--raw', 'Print only the object content payload', false)
    .action(async (hash, options) => {
      const globalOpts = program.opts();
      try {
        const result = await inspectRepositoryObject(process.cwd(), hash);

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (options.raw) {
          if (result.type === OBJECT_TYPES.BLOB) {
            process.stdout.write(
              result.binary
                ? `[binary blob: ${result.byteLength} bytes]\n`
                : result.parsed.text
            );
          } else {
            process.stdout.write(`${JSON.stringify(result.parsed, null, 2)}\n`);
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(`${colorize('Object:', 'bold', useColor)} ${colorize(result.hash, 'cyan', useColor)}\n`);
        process.stdout.write(`Type:       ${colorize(result.type, 'green', useColor)}\n`);
        process.stdout.write(`Raw size:   ${result.byteLength} bytes\n`);
        process.stdout.write(`Stored:     ${result.compressedLength} bytes (Zlib)\n\n`);

        if (result.type === OBJECT_TYPES.BLOB) {
          if (result.binary) {
            process.stdout.write(colorize(`[binary content: ${result.byteLength} bytes]\n`, 'yellow', useColor));
          } else {
            process.stdout.write(result.parsed.text);
            if (!result.parsed.text.endsWith('\n')) {
              process.stdout.write('\n');
            }
          }
        } else if (result.type === OBJECT_TYPES.TREE) {
          for (const entry of result.parsed.entries) {
            process.stdout.write(
              `${entry.mode} ${colorize(entry.type.padEnd(4), 'dim', useColor)} ${colorize(entry.hash.slice(0, 12), 'cyan', useColor)}  ${entry.name}\n`
            );
          }
        } else if (result.type === OBJECT_TYPES.COMMIT) {
          process.stdout.write(`tree      ${result.parsed.tree}\n`);
          for (const parent of result.parsed.parents) {
            process.stdout.write(`parent    ${parent}\n`);
          }
          process.stdout.write(`author    ${result.parsed.author}\n`);
          process.stdout.write(`timestamp ${result.parsed.timestamp}\n\n`);
          process.stdout.write(`${result.parsed.message}\n`);
        } else if (result.type === OBJECT_TYPES.TAG) {
          process.stdout.write(`object    ${result.parsed.object}\n`);
          process.stdout.write(`type      ${result.parsed.type}\n`);
          process.stdout.write(`tag       ${result.parsed.tag}\n`);
          process.stdout.write(`tagger    ${result.parsed.tagger}\n`);
          process.stdout.write(`timestamp ${result.parsed.timestamp}\n`);
          if (result.parsed.message) {
            process.stdout.write(`\n${result.parsed.message}\n`);
          }
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
