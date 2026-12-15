import { describe, expect, it } from 'vitest';
import { runBenchmarks } from '../../benchmarks/run-benchmarks.js';

describe('Phase 13 Performance Benchmarks (100 & 1,000 files)', () => {
  it('measures median/p95 latency, storage ratios, and incremental sync reduction', async () => {
    const report = await runBenchmarks({ sizes: [100, 1000], runs: 2 });

    expect(report.hardware.cpuCores).toBeGreaterThan(0);
    expect(report.results).toHaveLength(2);

    for (const row of report.results) {
      expect(row.localOperations.addMs.median).toBeGreaterThan(0);
      expect(row.localOperations.commitMs.p95).toBeGreaterThanOrEqual(row.localOperations.commitMs.median);
      expect(row.localOperations.checkoutMs.median).toBeGreaterThan(0);
      expect(row.resources.peakRssMB).toBeGreaterThan(0);
      expect(row.storage.deduplicationRatio).toBeGreaterThan(1);
      expect(row.storage.compressionRatio).toBeGreaterThan(1);
      expect(row.synchronization.incrementalTransferBytes).toBeLessThan(
        row.synchronization.fullTransferBaselineBytes
      );
      expect(row.synchronization.syncReductionPct).toBeGreaterThan(50);
    }
  }, 90_000);
});
