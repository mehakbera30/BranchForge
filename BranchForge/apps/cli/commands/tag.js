import { createTag, deleteTag, listTags } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

export function registerTagCommand(program) {
  program
    .command('tag')
    .description('List, create (lightweight or annotated), or delete tags')
    .argument('[name]', 'Tag name to create or delete')
    .argument('[target]', 'Target commit/branch', 'HEAD')
    .option('-a, --annotated', 'Create an annotated tag object', false)
    .option('-m, --message <message>', 'Tag annotation message')
    .option('-d, --delete', 'Delete a tag', false)
    .action(async (name, target, options) => {
      const globalOpts = program.opts();
      const useColor = supportsColor();

      try {
        if (options.delete) {
          if (!name) throw new Error('Usage: forge tag -d <tag-name>');
          const res = await deleteTag(process.cwd(), name);
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(`Deleted tag ${colorize(res.deleted, 'red', useColor)}\n`);
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (name) {
          const res = await createTag(process.cwd(), name, target, {
            annotated: Boolean(options.annotated || options.message),
            message: options.message || ''
          });
          if (globalOpts.json) {
            process.stdout.write(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
          } else {
            process.stdout.write(
              `Created ${res.annotated ? 'annotated' : 'lightweight'} tag ${colorize(res.name, 'green', useColor)} -> ${res.targetHash.slice(0, 7)}\n`
            );
          }
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const list = await listTags(process.cwd());
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...list }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (list.tags.length === 0) {
          process.stdout.write('No tags yet.\n');
        } else {
          for (const t of list.tags) {
            process.stdout.write(
              `${colorize(t.name, 'cyan', useColor)}  ${t.targetHash.slice(0, 7)}${t.message ? `  ${t.message}` : ''}\n`
            );
          }
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
