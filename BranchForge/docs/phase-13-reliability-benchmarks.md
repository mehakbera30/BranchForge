# Phase 13 — Reliability, Recovery & Performance Benchmarks

## 1. Crash Recovery & Concurrency Suite (`tests/recovery/recovery.test.js`)

- **Interrupted Temp & Stale Lock Recovery:** Verifies `.forge/.tmp-*` partial files never corrupt verified object storage and dead-PID `.lock` files are safely reclaimed on subsequent staging/commit operations.
- **Active Concurrency & Parallel CAS Safety:** Confirms `acquireLock` throws `LockError` on live locks, parallel identical `ObjectStore.writeBlob` writes remain consistent, and parallel `compareAndSwapReference` updates allow exactly one winner (`ok: true`) while rejecting stale baselines (`ok: false`).
- **Corruption & Worktree Protection:** Verifies `verifyRepository` flags bit-rot/corrupted objects, dirty checkout protection rejects `checkoutTarget` (`DIRTY_WORKTREE`) without losing uncommitted edits, and `ServerRepoStorage` enforces `maxRepoBytes` quota limits.

## 2. Benchmark Suite (`benchmarks/run-benchmarks.js`)

Measured on **Windows (`win32 x64`), Node.js `v26.15.0`, `12th Gen Intel(R) Core(TM) i5-1235U` (12 cores, 7836 MB RAM)** across `runs = 2`:

| Metric | 100 Files (Median / p95) | 1,000 Files (Median / p95) |
| --- | --- | --- |
| `forge init` | 39.09 ms / 203.06 ms | 37.68 ms / 68.95 ms |
| `forge add .` | 989.04 ms / 1625.69 ms | 8251.9 ms / 10790.8 ms |
| `forge commit` | 58.74 ms / 77.06 ms | 58.83 ms / 68.16 ms |
| `forge status` | 273.55 ms / 352.34 ms | 1477.95 ms / 2032.1 ms |
| `computeMyersDiff` (500 lines) | 0.16 ms / 2.13 ms | 0.04 ms / 0.12 ms |
| `mergeTextThreeWay` (500 lines) | 0.69 ms / 4.3 ms | 0.28 ms / 0.39 ms |
| Memory (`rss` / `heapUsed`) | 54.5 MB / 10.8 MB | 71.2 MB / 18.5 MB |
| Deduplication Ratio | 3.06x | 3.09x |
| Zlib Compression Ratio | 4.54x | 4.61x |
| Incremental vs Full Sync | 9,154 B vs 50,058 B (81.7% saved) | 89,254 B vs 496,459 B (82% saved) |

Note: Run larger scales via `node benchmarks/run-benchmarks.js --sizes=100,1000,10000 --runs=3`.
