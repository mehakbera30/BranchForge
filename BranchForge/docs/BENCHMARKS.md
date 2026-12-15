# BranchForge Performance Benchmarks

All results below were measured directly on the repository using `benchmarks/run-benchmarks.js` (`benchmarks/latest-report.json`).

## Runtime Environment

- **Platform:** `win32 (x64)`
- **Node.js:** `v26.15.0`
- **CPU:** `12th Gen Intel(R) Core(TM) i5-1235U` (12 logical cores)
- **System Memory:** `7,836 MB`
- **Generated At:** `2026-12-15T06:11:01.466Z`

## Methodology

- Isolated temporary repositories created per run (`runs: 2` for 100 and 1,000 files; `runs: 1` for 10,000 files).
- Synthetic workload includes ~33% identical boilerplate modules (exercising CAS deduplication) and 5% binary assets (512-byte binary payloads with NUL bytes).
- Incremental synchronization measures bytes required for a single-file edit commit relative to a full reachable baseline.
- Network push and clone latencies measure end-to-end HTTP transfer against an isolated Express + `ServerRepoStorage` instance (`100` and `1,000` files).

## File-Scale Results

| Scale | `init` (med) | `add` (med) | `commit` (med / p95) | `checkout` (med / p95) | `status` (med) | `push` / `clone` | Peak RSS |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **100 files** | 15.35 ms | 439.20 ms | 31.66 / 38.19 ms | 53.22 / 179.35 ms | 76.14 ms | 1,207.77 / 2,461.72 ms | 109.6 MB |
| **1,000 files** | 34.17 ms | 8,727.33 ms | 60.64 / 97.83 ms | 706.90 / 1,118.08 ms | 2,425.42 ms | 14,385.30 / 23,253.68 ms | 120.0 MB |
| **10,000 files** | 55.99 ms | 105,218.45 ms | 202.36 / 202.36 ms | 7,155.85 / 7,155.85 ms | 36,539.35 ms | — | 77.5 MB |

### Algorithm, Storage & Incremental Sync Metrics

| Scale | Myers Diff (500 lines) | 3-Way Merge (500 lines) | Deduplication Ratio | Zlib Compression Ratio | Incremental Sync Reduction |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **100 files** | 0.24 ms | 0.63 ms | 2.97× | 4.61× | 82.1% (`9,164` vs `51,213` B) |
| **1,000 files** | 0.22 ms | 0.74 ms | 3.00× | 4.69× | 82.4% (`89,354` vs `506,524` B) |
| **10,000 files** | 0.97 ms | 2.73 ms | 3.00× | 4.73× | 82.3% (`900,254` vs `5,089,025` B) |

## History & Branch Scale Workload (1,000 Commits & 100 Branches)

| Metric | Measured Result |
| :--- | :--- |
| Commits Created | `1,000` |
| Commit Latency (Median / P95) | `77.81 ms` / `115.42 ms` |
| Branches Created | `100` |
| Branch Create Latency (Median / P95) | `25.29 ms` / `37.42 ms` |
| Branch Checkout Latency | `80.73 ms` |
| Peak Memory (RSS / Heap Used) | `85.1 MB` / `36.9 MB` |
| CPU Time (User / System) | `16,469 ms` / `73,594 ms` |

> **Engineering Observation:** On Windows NTFS, per-object `fsync` (`handle.sync()` in `writeFileAtomic`) dominates `add` and `clone` wall-clock time at 10,000+ objects (`~10 ms` per `FlushFileBuffers` syscall). Commit creation itself stays sub-210 ms even at 10,000 tracked files because tree structural sharing reuses unmodified blobs and subtrees.

## Reproducing Benchmarks

```powershell
# Default CI smoke check (fast)
node benchmarks/run-benchmarks.js --sizes=100 --runs=2 --no-scale

# Full suite (100 / 1,000 / 10,000 files + 1,000 commits + 100 branches)
node benchmarks/run-benchmarks.js --sizes=100,1000,10000 --runs=2 --commits=1000 --branches=100 --out=benchmarks/latest-report.json

# Optional 50,000-file stress test (kept separate from CI)
node benchmarks/run-benchmarks.js --stress --runs=1 --no-scale --no-network
```
