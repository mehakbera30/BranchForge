import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import {
  addRemote,
  checkoutTarget,
  cloneRemote,
  createBranch,
  createCommit,
  getRepositoryStats,
  getRepositoryStatus,
  initRepository,
  openRepository,
  pushRemote,
  stagePaths
} from '@branchforge/core';
import { computeMyersDiff } from '@branchforge/diff-engine';
import { mergeTextThreeWay } from '@branchforge/merge-engine';
import { collectReachableObjects } from '@branchforge/sync-protocol';
import { createApp } from '../apps/api/src/app.js';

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

function updatePeakMem(tracker) {
  const m = process.memoryUsage();
  const rssMB = Number((m.rss / (1024 * 1024)).toFixed(1));
  const heapUsedMB = Number((m.heapUsed / (1024 * 1024)).toFixed(1));
  if (rssMB > tracker.peakRssMB) tracker.peakRssMB = rssMB;
  if (heapUsedMB > tracker.peakHeapUsedMB) tracker.peakHeapUsedMB = heapUsedMB;
}

async function measurePushAndClone(repoDir, fileCount, tempParent) {
  const storageDir = path.join(tempParent, `srv-${fileCount}-${Date.now()}`);
  const { app } = createApp({
    config: {
      storageRoot: storageDir,
      jwtAccessSecret: 'bench-acc',
      jwtRefreshSecret: 'bench-ref'
    },
    rateLimits: { authMax: 1000, apiMax: 10000 }
  });

  let server;
  let originUrl;
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      originUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  try {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'benchuser',
      email: 'bench@example.com',
      password: 'Password123!'
    });
    const token = reg.body.accessToken;
    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'benchrepo', visibility: 'public' });

    const remoteUrl = `${originUrl}/benchuser/benchrepo`;
    await addRemote(repoDir, 'origin', remoteUrl);
    const pushRes = await timeOp(() => pushRemote(repoDir, 'origin', 'main', { token }));

    const cloneDir = path.join(tempParent, `clone-${fileCount}-${Date.now()}`);
    const cloneRes = await timeOp(() => cloneRemote(remoteUrl, cloneDir, { token }));
    await fs.rm(cloneDir, { recursive: true, force: true }).catch(() => {});

    return {
      pushMs: Number(pushRes.ms.toFixed(2)),
      cloneMs: Number(cloneRes.ms.toFixed(2))
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runHistoryAndBranchScale({ commitCount = 1000, branchCount = 100 } = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-bench-scale-'));
  const memTracker = { peakRssMB: 0, peakHeapUsedMB: 0 };
  const cpuStart = process.cpuUsage();

  try {
    await initRepository(tempDir);
    const filePath = path.join(tempDir, 'history.txt');
    const commitLatencies = [];
    const branchLatencies = [];

    for (let i = 0; i < commitCount; i += 1) {
      await fs.writeFile(filePath, `revision ${i}\n`, 'utf8');
      await stagePaths(tempDir, ['history.txt']);
      const res = await timeOp(() => createCommit(tempDir, { message: `Commit #${i + 1}` }));
      commitLatencies.push(res.ms);
      if (i % 100 === 0) updatePeakMem(memTracker);
    }

    for (let b = 0; b < branchCount; b += 1) {
      const res = await timeOp(() => createBranch(tempDir, `branch-${b + 1}`));
      branchLatencies.push(res.ms);
    }

    const checkoutSwitch = await timeOp(() => checkoutTarget(tempDir, 'branch-1'));
    updatePeakMem(memTracker);
    const cpuDelta = process.cpuUsage(cpuStart);

    return {
      commitCount,
      branchCount,
      commitMs: {
        median: percentile(commitLatencies, 50),
        p95: percentile(commitLatencies, 95)
      },
      branchCreateMs: {
        median: percentile(branchLatencies, 50),
        p95: percentile(branchLatencies, 95)
      },
      checkoutMs: Number(checkoutSwitch.ms.toFixed(2)),
      resources: {
        peakRssMB: memTracker.peakRssMB,
        peakHeapUsedMB: memTracker.peakHeapUsedMB,
        cpuUserMs: Number((cpuDelta.user / 1000).toFixed(1)),
        cpuSystemMs: Number((cpuDelta.system / 1000).toFixed(1))
      }
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}

/**
 * Run reproducible BranchForge benchmarks across file-count scales (100, 1,000, 10,000, optional 50,000)
 * plus optional 1,000-commit and 100-branch scale workloads.
 *
 * @param {object} [options]
 * @param {number[]} [options.sizes=[100, 1000]]
 * @param {number} [options.runs=3]
 * @param {boolean} [options.includeBinary=true]
 * @param {boolean} [options.includeSyncNetwork=false]
 * @param {boolean} [options.includeScaleWorkload=false]
 * @param {number} [options.commitCount=1000]
 * @param {number} [options.branchCount=100]
 */
export async function runBenchmarks({
  sizes = [100, 1000],
  runs = 3,
  includeBinary = true,
  includeSyncNetwork = false,
  networkMaxFiles = 1000,
  includeScaleWorkload = false,
  commitCount = 1000,
  branchCount = 100,
  verbose = false
} = {}) {
  const hardware = {
    platform: `${process.platform} (${process.arch})`,
    nodeVersion: process.version,
    cpuModel: os.cpus()[0]?.model || 'unknown',
    cpuCores: os.cpus().length,
    totalMemoryMB: Math.round(os.totalmem() / (1024 * 1024))
  };

  const results = [];

  for (const fileCount of sizes) {
    const effectiveRuns = fileCount >= 10_000 ? Math.min(runs, 1) : runs;
    const initLatencies = [];
    const addLatencies = [];
    const commitLatencies = [];
    const checkoutLatencies = [];
    const statusLatencies = [];
    const diffLatencies = [];
    const mergeLatencies = [];
    const pushLatencies = [];
    const cloneLatencies = [];
    const memTracker = { peakRssMB: 0, peakHeapUsedMB: 0 };
    const cpuStart = process.cpuUsage();

    let lastStats = null;
    let incrementalSyncBytes = 0;
    let fullBaselineBytes = 0;

    for (let r = 0; r < effectiveRuns; r += 1) {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `bf-bench-${fileCount}-`));
      try {
        const initRes = await timeOp(() => initRepository(tempDir));
        initLatencies.push(initRes.ms);

        // Generate synthetic text + binary files (~30% duplicate content to exercise CAS)
        const dir = path.join(tempDir, 'src');
        await fs.mkdir(dir, { recursive: true });
        for (let i = 0; i < fileCount; i += 1) {
          if (includeBinary && i % 20 === 19) {
            const binBuf = Buffer.alloc(512);
            binBuf[0] = 0x89;
            binBuf[1] = 0x50;
            binBuf[2] = 0x00;
            binBuf.writeUInt32BE(i, 4);
            await fs.writeFile(path.join(dir, `asset_${i}.bin`), binBuf);
          } else {
            const payload =
              i % 3 === 0
                ? '// shared boilerplate module\n'.repeat(18)
                : `export const id_${i} = ${i};\n` + '// branchforge benchmark line\n'.repeat(15);
            await fs.writeFile(path.join(dir, `file_${i}.js`), payload, 'utf8');
          }
        }

        const addRes = await timeOp(() => stagePaths(tempDir, ['.']));
        addLatencies.push(addRes.ms);

        const commit1 = await timeOp(() => createCommit(tempDir, { message: `Bench ${fileCount} files` }));
        commitLatencies.push(commit1.ms);

        await createBranch(tempDir, 'bench-branch');

        const statusRes = await timeOp(() => getRepositoryStatus(tempDir));
        statusLatencies.push(statusRes.ms);

        // Edit 1 file -> incremental commit, checkout, & sync delta measurement
        await fs.writeFile(path.join(dir, 'file_1.js'), 'export const id_1 = 999;\n', 'utf8');
        await stagePaths(tempDir, ['src/file_1.js']);
        const commit2 = await createCommit(tempDir, { message: 'Incremental single-file edit' });

        const coRes = await timeOp(() => checkoutTarget(tempDir, 'bench-branch'));
        checkoutLatencies.push(coRes.ms);
        await checkoutTarget(tempDir, 'main');

        if (includeSyncNetwork && fileCount <= networkMaxFiles && r === effectiveRuns - 1) {
          if (verbose) process.stderr.write(`[bench] measuring push & clone for ${fileCount} files...\n`);
          const net = await measurePushAndClone(tempDir, fileCount, os.tmpdir());
          pushLatencies.push(net.pushMs);
          cloneLatencies.push(net.cloneMs);
        }

        if (r === effectiveRuns - 1) {
          lastStats = await getRepositoryStats(tempDir);
          const { objectStore } = await openRepository(tempDir);
          const fullDelta = await collectReachableObjects(objectStore, [commit2.hash], []);
          const incDelta = await collectReachableObjects(
            objectStore,
            [commit2.hash],
            [commit1.result.hash]
          );

          fullBaselineBytes = 0;
          for (const h of fullDelta) fullBaselineBytes += (await objectStore.readObject(h)).byteLength;
          incrementalSyncBytes = 0;
          for (const h of incDelta) incrementalSyncBytes += (await objectStore.readObject(h)).byteLength;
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

        updatePeakMem(memTracker);
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      }
    }

    const cpuDelta = process.cpuUsage(cpuStart);
    results.push({
      fileCount,
      runs: effectiveRuns,
      localOperations: {
        initMs: { median: percentile(initLatencies, 50), p95: percentile(initLatencies, 95) },
        addMs: { median: percentile(addLatencies, 50), p95: percentile(addLatencies, 95) },
        commitMs: { median: percentile(commitLatencies, 50), p95: percentile(commitLatencies, 95) },
        checkoutMs: { median: percentile(checkoutLatencies, 50), p95: percentile(checkoutLatencies, 95) },
        statusMs: { median: percentile(statusLatencies, 50), p95: percentile(statusLatencies, 95) }
      },
      algorithms: {
        myersDiff500LinesMs: { median: percentile(diffLatencies, 50), p95: percentile(diffLatencies, 95) },
        threeWayMerge500LinesMs: { median: percentile(mergeLatencies, 50), p95: percentile(mergeLatencies, 95) }
      },
      networkOperations:
        pushLatencies.length > 0
          ? {
              pushMs: { median: percentile(pushLatencies, 50), p95: percentile(pushLatencies, 95) },
              cloneMs: { median: percentile(cloneLatencies, 50), p95: percentile(cloneLatencies, 95) }
            }
          : null,
      resources: {
        peakRssMB: memTracker.peakRssMB,
        peakHeapUsedMB: memTracker.peakHeapUsedMB,
        cpuUserMs: Number((cpuDelta.user / 1000).toFixed(1)),
        cpuSystemMs: Number((cpuDelta.system / 1000).toFixed(1))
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

  let historyAndBranchScale = null;
  if (includeScaleWorkload) {
    if (verbose) process.stderr.write(`[bench] running ${commitCount} commits & ${branchCount} branches scale workload...\n`);
    historyAndBranchScale = await runHistoryAndBranchScale({ commitCount, branchCount });
  }

  return {
    generatedAt: new Date().toISOString(),
    methodology:
      'Isolated temp repositories; ~33% duplicate blobs + 5% binary assets; single-file incremental edit measured against full reachable baseline.',
    workloadConfig: {
      sizes,
      runs,
      includeBinary,
      includeSyncNetwork,
      includeScaleWorkload,
      commitCount: includeScaleWorkload ? commitCount : 0,
      branchCount: includeScaleWorkload ? branchCount : 0
    },
    hardware,
    results,
    historyAndBranchScale
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const sizesArg = process.argv.find((a) => a.startsWith('--sizes='))?.split('=')[1];
  const runsArg = process.argv.find((a) => a.startsWith('--runs='))?.split('=')[1];
  const outArg = process.argv.find((a) => a.startsWith('--out='))?.split('=')[1];
  const stress = process.argv.includes('--stress');
  const includeScaleWorkload = !process.argv.includes('--no-scale');
  const includeSyncNetwork = !process.argv.includes('--no-network');
  const networkMaxFiles = process.argv.includes('--network-all') ? 50000 : 1000;
  const verbose = process.argv.includes('--verbose');
  const commitsArg = process.argv.find((a) => a.startsWith('--commits='))?.split('=')[1];
  const branchesArg = process.argv.find((a) => a.startsWith('--branches='))?.split('=')[1];

  const defaultSizes = stress ? [100, 1000, 10000, 50000] : [100, 1000, 10000];
  const sizes = sizesArg ? sizesArg.split(',').map((n) => Number.parseInt(n, 10)).filter(Boolean) : defaultSizes;
  const runs = runsArg ? Number.parseInt(runsArg, 10) : 2;
  const commitCount = commitsArg ? Number.parseInt(commitsArg, 10) : 1000;
  const branchCount = branchesArg ? Number.parseInt(branchesArg, 10) : 100;

  const report = await runBenchmarks({
    sizes,
    runs,
    includeBinary: true,
    includeSyncNetwork,
    networkMaxFiles,
    includeScaleWorkload,
    commitCount,
    branchCount,
    verbose
  });

  if (outArg) {
    const absOut = path.resolve(outArg);
    await fs.mkdir(path.dirname(absOut), { recursive: true });
    await fs.writeFile(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
