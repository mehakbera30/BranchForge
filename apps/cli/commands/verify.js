import { verifyRepository } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register the `forge verify` command.
 *
 * @param {import('commander').Command} program
 */
export function registerVerifyCommand(program) {
  program
    .command('verify')
    .description('Verify cryptographic integrity and reachability of all objects, refs, and index')
    .action(async () => {
      const globalOpts = program.opts();
      try {
        const report = await verifyRepository(process.cwd());

        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          process.exitCode = report.ok ? EXIT_CODES.SUCCESS : EXIT_CODES.CORRUPT_OBJECT;
          return;
        }

        const useColor = supportsColor();
        const badge = report.ok
          ? colorize('OK', 'green', useColor)
          : colorize('FAILED', 'red', useColor);

        process.stdout.write(`Repository verification: ${badge}\n`);
        process.stdout.write(
          `Objects verified: ${report.verifiedObjects}/${report.totalObjects} ` +
            `(blobs: ${report.byType.blob}, trees: ${report.byType.tree}, commits: ${report.byType.commit}, tags: ${report.byType.tag})\n`
        );
        process.stdout.write(
          `Storage: ${report.totalRawBytes} bytes raw -> ${report.totalCompressedBytes} bytes compressed\n`
        );
        process.stdout.write(
          `Refs checked: ${report.refCount} | Index entries checked: ${report.indexEntryCount}\n`
        );

        if (report.corruptObjects.length > 0) {
          process.stdout.write(colorize('\nCorrupt objects:\n', 'red', useColor));
          for (const item of report.corruptObjects) {
            process.stdout.write(`  - ${item.hash}: ${item.reason}\n`);
          }
        }

        if (report.missingReferences.length > 0) {
          process.stdout.write(colorize('\nMissing object references:\n', 'red', useColor));
          for (const item of report.missingReferences) {
            process.stdout.write(
              `  - ${item.fromType} ${item.from.slice(0, 12)} -> missing ${item.expectedType} ${item.missingHash} (${item.detail})\n`
            );
          }
        }

        if (report.brokenRefs.length > 0) {
          process.stdout.write(colorize('\nBroken references:\n', 'red', useColor));
          for (const item of report.brokenRefs) {
            process.stdout.write(`  - ${item.ref}: ${item.reason}\n`);
          }
        }

        if (report.brokenIndexEntries.length > 0) {
          process.stdout.write(colorize('\nBroken index entries:\n', 'red', useColor));
          for (const item of report.brokenIndexEntries) {
            process.stdout.write(`  - ${item.path} (${item.hash}): ${item.reason}\n`);
          }
        }

        process.exitCode = report.ok ? EXIT_CODES.SUCCESS : EXIT_CODES.CORRUPT_OBJECT;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
