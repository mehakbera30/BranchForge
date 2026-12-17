import { getRepositoryStats } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

export function registerStatsCommand(program) {
  program
    .command('stats')
    .description('Display measured deduplication, compression, history, and latency metrics')
    .action(async () => {
      const globalOpts = program.opts();
      try {
        const stats = await getRepositoryStats(process.cwd());
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...stats }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        process.stdout.write(`${colorize('BranchForge Storage & History Intelligence', 'bold', useColor)}\n`);
        process.stdout.write(`Historical snapshot size: ${stats.historicalLogicalBytes} bytes\n`);
        process.stdout.write(`Unique raw object content: ${stats.uniqueRawBytes} bytes (${stats.objectCount} objects)\n`);
        process.stdout.write(`Compressed store on disk:  ${stats.compressedBytes} bytes\n`);
        process.stdout.write(
          `Deduplication: ${colorize(`${stats.deduplicationRatio}x`, 'green', useColor)} (${stats.deduplicationSavedBytes} bytes saved across snapshots)\n`
        );
        process.stdout.write(
          `Zlib compression: ${colorize(`${stats.compressionRatio}x`, 'cyan', useColor)} (${stats.compressionSavedBytes} bytes saved on disk)\n`
        );
        process.stdout.write(
          `History: ${stats.commitCount} commits across ${stats.branchCount} branch(es), ${stats.tagCount} tag(s)\n`
        );
        if (stats.measuredOperations > 0) {
          process.stdout.write(
            `Avg instrumented CLI duration: ${stats.avgCommandLatencyMs} ms (${stats.measuredOperations} recorded ops)\n`
          );
        }
        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
