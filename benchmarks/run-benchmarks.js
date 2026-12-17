import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createCommit,
  getRepositoryStats,
  getRepositoryStatus,
  initRepository,
  openRepository,
  stagePaths
} from '@branchforge/core';
import { computeMyersDiff } from '@branchforge/diff-engine';
import { mergeTextThreeWay } from '@branchforge/merge-engine';
import { collectReachableObjects } from '@branchforge/sync-protocol';

// Bound fixture and reporting I/O independently of the timed version-control operations.
async function batches(items, task) {
  const output=[];
  for(let i=0;i<items.length;i+=8) output.push(...await Promise.all(items.slice(i,i+8).map(task)));
  return output;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function timeOp(fn) {
  const start = performance.now();
  const result = await fn();
  return { ms: performance.now() - start, result };
}

/**
 * Run reproducible BranchForge benchmarks across file-count scales (100, 1000, 10000).
 *
 * @param {object} [options]
 * @param {number[]} [options.sizes=[100, 1000]]
 * @param {number} [options.runs=3]
 */
export async function runBenchmarks({ sizes = [100, 1000], runs = 3 } = {}) {
  const hardware = {
    platform: `${process.platform} (${process.arch})`,
    nodeVersion: process.version,
    cpuModel: os.cpus()[0]?.model || 'unknown',
    cpuCores: os.cpus().length,
    totalMemoryMB: Math.round(os.totalmem() / (1024 * 1024))
  };

  const results = [];

  for (const fileCount of sizes) {
    const initLatencies = [];
    const addLatencies = [];
    const commitLatencies = [];
    const statusLatencies = [];
    const diffLatencies = [];
    const mergeLatencies = [];

    let lastStats = null;
    let incrementalSyncBytes = 0;
    let fullBaselineBytes = 0;

    for (let r = 0; r < runs; r += 1) {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `bf-bench-${fileCount}-`));
      try {
        const initRes = await timeOp(() => initRepository(tempDir));
        initLatencies.push(initRes.ms);

        // Generate synthetic text files (~512 bytes each, ~30% duplicate content to exercise CAS)
        const dir = path.join(tempDir, 'src');
        await fs.mkdir(dir, { recursive: true });
        await batches(Array.from({length:fileCount},(_,i)=>i), async i=>{
          const payload =
            i % 3 === 0
              ? '// shared boilerplate module\n'.repeat(18)
              : `export const id_${i} = ${i};\n` + '// branchforge benchmark line\n'.repeat(15);
          await fs.writeFile(path.join(dir, `file_${i}.js`), payload, 'utf8');
        });

        const addRes = await timeOp(() => stagePaths(tempDir, ['.']));
        addLatencies.push(addRes.ms);

        const commit1 = await timeOp(() => createCommit(tempDir, { message: `Bench ${fileCount} files` }));
        commitLatencies.push(commit1.ms);

        const statusRes = await timeOp(() => getRepositoryStatus(tempDir));
        statusLatencies.push(statusRes.ms);

        // Edit 1 file -> incremental commit & sync delta measurement
        await fs.writeFile(path.join(dir, 'file_1.js'), 'export const id_1 = 999;\n', 'utf8');
        await stagePaths(tempDir, ['src/file_1.js']);
        const commit2 = await createCommit(tempDir, { message: 'Incremental single-file edit' });

        if (r === runs - 1) {
          lastStats = await getRepositoryStats(tempDir);
          const { objectStore } = await openRepository(tempDir);
          const fullDelta = await collectReachableObjects(objectStore, [commit2.hash], []);
          const incDelta = await collectReachableObjects(
            objectStore,
            [commit2.hash],
            [commit1.result.hash]
          );

          const hashes=[...new Set([...fullDelta,...incDelta])];
          const sizesByHash=new Map(await batches(hashes,async h=>[h,(await objectStore.readObject(h)).byteLength]));
          const sum=delta=>[...delta].reduce((total,h)=>total+sizesByHash.get(h),0);
          fullBaselineBytes=sum(fullDelta);
          incrementalSyncBytes=sum(incDelta);
        }

        // Algorithm benchmarks (Myers diff + 3-way merge on 500-line inputs)
        const linesA = Array.from({ length: 500 }, (_, i) => `const line_${i} = ${i};`);
        const linesB = [...linesA];
        linesB[10] = 'const line_10 = "edited";';
        linesB[420] = 'const line_420 = "edited";';
        const linesC = [...linesA];
        linesC[250] = 'const line_250 = "incoming";';

        diffLatencies.push((await timeOp(() => computeMyersDiff(linesA, linesB))).ms);
        mergeLatencies.push(
          (
            await timeOp(() =>
              mergeTextThreeWay(linesA.join('\n'), linesB.join('\n'), linesC.join('\n'))
            )
          ).ms
        );
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      }
    }

    const mem = process.memoryUsage();
    results.push({
      fileCount,
      runs,
      localOperations: {
        initMs: { median: percentile(initLatencies, 50), p95: percentile(initLatencies, 95) },
        addMs: { median: percentile(addLatencies, 50), p95: percentile(addLatencies, 95) },
        commitMs: { median: percentile(commitLatencies, 50), p95: percentile(commitLatencies, 95) },
        statusMs: { median: percentile(statusLatencies, 50), p95: percentile(statusLatencies, 95) }
      },
      algorithms: {
        myersDiff500LinesMs: { median: percentile(diffLatencies, 50), p95: percentile(diffLatencies, 95) },
        threeWayMerge500LinesMs: { median: percentile(mergeLatencies, 50), p95: percentile(mergeLatencies, 95) }
      },
      resources: {
        rssMB: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(1))
      },
      storage: {
        historicalLogicalBytes: lastStats.historicalLogicalBytes,
        uniqueRawBytes: lastStats.uniqueRawBytes,
        compressedBytes: lastStats.compressedBytes,
        deduplicationRatio: lastStats.deduplicationRatio,
        compressionRatio: lastStats.compressionRatio
      },
      synchronization: {
        fullTransferBaselineBytes: fullBaselineBytes,
        incrementalTransferBytes: incrementalSyncBytes,
        syncReductionPct:
          fullBaselineBytes > 0
            ? Number((((fullBaselineBytes - incrementalSyncBytes) / fullBaselineBytes) * 100).toFixed(1))
            : 0
      }
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    hardware,
    results
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const sizesArg = process.argv.find((a) => a.startsWith('--sizes='))?.split('=')[1];
  const runsArg = process.argv.find((a) => a.startsWith('--runs='))?.split('=')[1];
  const sizes = sizesArg ? sizesArg.split(',').map((n) => Number.parseInt(n, 10)).filter(Boolean) : [100, 1000, 10000];
  const runs = runsArg ? Number.parseInt(runsArg, 10) : 3;

  const report = await runBenchmarks({ sizes, runs });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
