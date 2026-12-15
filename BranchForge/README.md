# BranchForge

**BranchForge** is a distributed version control system (DVCS) built from scratch in ES6+ JavaScript (`Node.js`, `Express`, `MongoDB`, `React 19`, `Vite`, and `npm workspaces`). It implements a complete content-addressable local engine, a cross-platform CLI (`forge`), a self-hosted remote repository server with RBAC and resumable synchronization, collaborative pull requests with three-way conflict resolution, real contribution analytics, Repository Time Machine, and the **ForgeLens** engine visualizer.

---

## Problem Statement

Most developers treat version control as a black box—memorizing commands without understanding how immutable snapshots, Merkle trees, staging indexes, three-way merges, and delta synchronization actually guarantee integrity under concurrent edits or crashes. **BranchForge** solves this by implementing every layer of a modern DVCS cleanly from first principles while pairing the engine with live execution telemetry (**ForgeLens**) and full-stack collaborative hosting.

## Key Features

- **Content-Addressable Engine (`@branchforge/core`):** Immutable `blob`, `tree`, `commit`, and `tag` objects hashed with `SHA-256` prior to `Zlib` compression, stored in a two-level fan-out layout (`.forge/objects/<hh>/<rest>`) with automatic deduplication and atomic `fsync` + rename writes.
- **Staging, DAG & Branching:** POSIX-sorted staging index (`.forge/index`), bottom-up directory tree construction with structural sharing, commit DAG traversal, lightweight & annotated tags, detached `HEAD`, reflogs, and safe two-tree checkout preserving local modifications and unstaged deletions.
- **Custom Diff & Merge Engines (`@branchforge/diff-engine`, `@branchforge/merge-engine`):** Myers ($O((N+M)D)$) and LCS ($O(NM)$) line diffing, binary file detection, unified & split diff hunks, Lowest Common Ancestor (LCA) computation, and three-way merging with `<<<<<<<` / `=======` / `>>>>>>>` conflict tracking.
- **Crash Recovery & Concurrency:** Repository operation locks (`.forge/operation.lock`), operation journaling (`.forge/journal.json`), mid-checkout rollback, stale lock/temp cleanup (`recoverRepository`), and atomic Compare-And-Swap (`CAS`) local and remote reference updates.
- **Resumable Remote Sync (`@branchforge/sync-protocol`):** HTTP+JSON push/fetch/clone with DAG reachability delta negotiation, chunked batch uploads, resumable `TransferSession` recovery, bounded retries, transfer cancellation (`/sync/abort`), and non-fast-forward / protected-branch enforcement.
- **Full-Stack Hosting & Collaboration (`@branchforge/api`, `@branchforge/web`):** JWT access + rotating refresh tokens, scoped CLI Personal Access Tokens, 5-tier RBAC (`owner`, `administrator`, `maintainer`, `contributor`, `viewer`), global pull request inbox, inline line comments, 3-panel browser merge conflict resolver, timezone-aware contribution heatmap & streaks, storage intelligence, Repository Time Machine, and explicit isolated Demo Mode.

---

## Application Screenshots

### Workspace Dashboard & Contribution Activity
![BranchForge Dashboard](docs/screenshots/dashboard.png)

### Interactive Commit DAG & Branch History
![BranchForge Commit Graph](docs/screenshots/commit-graph.png)

### Global Pull Requests & Inline Diff Review
![BranchForge Pull Requests](docs/screenshots/pull-requests.png)

### ForgeLens Engine Visualizer
![BranchForge ForgeLens](docs/screenshots/forgelens.png)

---

## Architecture Overview

```text
+-----------------------------------------------------------------------+
|  CLI (apps/cli: forge)  <--->  Core Engine (packages/core)            |
|                                 |-- SHA-256 + Zlib Object Store       |
|                                 |-- Staging Index & Tree Builder      |
|                                 |-- Checkout, Merge, Reflog, Journal  |
|                                 '-- Diff, Merge, Sync, Event Packages |
+-----------------------------------------------------------------------+
                                    |  HTTP/JSON (Resumable Sync + CAS)
                                    v
+-----------------------------------------------------------------------+
|  Nginx Web Container (apps/web) --/api/*--> Express API (apps/api)    |
|  React 19 + Vite + Code Split               |-- MongoDB 7 (Metadata)  |
|                                             '-- CAS Storage (/data)   |
+-----------------------------------------------------------------------+
```

## Technology Stack

- **Core Engine & CLI:** Node.js (ES Modules), `node:crypto` (SHA-256), `node:zlib`, `commander`
- **Backend API & Database:** Express 4, MongoDB 7 / Mongoose 9, `jsonwebtoken`, `bcryptjs`, `helmet`, `cors`, `express-rate-limit`
- **Frontend UI:** React 19, Vite 6, Tailwind CSS v4, TanStack Query v5, Zustand v5, React Router v7, Framer Motion, Lucide React
- **Quality & DevOps:** Vitest, Supertest, Playwright, Docker & Docker Compose (multi-stage builds), Nginx, GitHub Actions

## Monorepo Structure

```text
BranchForge/
  apps/
    api/          # Express + MongoDB repository hosting API & CAS server storage
    cli/          # Cross-platform "forge" CLI entrypoint & commands
    web/          # React + Vite frontend, Nginx config, multi-stage Dockerfile
  packages/
    core/         # Local VCS engine (objects, index, commits, branches, refs, remotes, recovery)
    diff-engine/  # Myers & LCS diff algorithms + unified/split hunks
    merge-engine/ # Three-way text & tree merge engine
    sync-protocol/# Reachability traversal, object encoding, fast-forward verification
    event-recorder/# ForgeLens instrumentation & secret sanitization
    shared/       # Constants, error types, validation helpers
  tests/
    unit/         # Unit tests
    integration/  # CLI, API, sync, ForgeLens, and activity integration tests
    recovery/     # Crash recovery, lock contention, and CAS race tests
    performance/  # CI benchmark tests
    e2e/          # Playwright browser + CLI two-developer E2E tests
  benchmarks/     # Reproducible scale benchmark runner & JSON reports
  scripts/        # Checksum-verified backup & restore verification scripts
  docs/           # Architecture, internals, protocol, deployment, & interview docs
```

---

## Local Installation (Windows PowerShell)

Read [EMAIL-SETUP.md](EMAIL-SETUP.md) first for existing repositories and email verification.
 
Use Node.js 24.x for development. The test runner also supports Node.js 22.12+ on the 22.x line and Node.js 26 or newer.

```powershell
# 1. Install dependencies across all npm workspaces
npm ci

# 2. Generate secrets, enter SMTP settings and verify the connection
npm run setup:local
notepad .env
npm run check:email

# 3. Start MongoDB (local service or Docker Mongo container)
docker compose up -d mongo

# 4. Run the API server (http://localhost:4000) and Web dev server (http://localhost:5173)
npm run dev --workspace=@branchforge/api
npm run dev --workspace=@branchforge/web

# Optional: link the `forge` CLI globally
npm link --workspace=@branchforge/cli
```

## Docker Installation

```powershell
# Local development stack (Web on :8080, API on :4000, MongoDB on 127.0.0.1:27017)
docker compose build --no-cache
docker compose up -d
docker compose ps

# Production stack (requires strong secrets in .env.production; MongoDB stays internal)
npm run setup:production
notepad .env.production
npm run check:email -- .env.production
docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

---

## Complete Example Workflow

```powershell
# Initialize and commit locally
forge init my-project
cd my-project
Set-Content README.md "# My Project"
forge add .
forge commit -m "Initial commit"

# Authenticate and push to hosted remote
forge login --url http://localhost:4000 -u alice -p Password123!
forge remote add origin http://localhost:4000/alice/my-project
forge push origin main

# Branch, develop, and verify integrity
forge checkout -b feature-auth
Add-Content auth.js "export const auth = true;"
forge add .
forge commit -m "Add auth module"
forge push origin feature-auth
forge verify
```

---

## Measured Test & Benchmark Results

### Automated Testing

- **Vitest Suite (`npm test`):** **35 test files passed, 104 tests passed** (0 failed, 0 skipped).
- **Playwright E2E (`npm run test:e2e`):** **4 end-to-end workflows passed** against the production frontend build (`apps/web/dist`), live Express API, and real `forge` CLI subprocesses (including complete two-developer clean merge, merge-conflict resolution, session refresh rotation, and 390×844 mobile viewport checks).

### Production Frontend Bundle

- Initial entry JS chunk reduced from **577.12 KB** minified (**171.01 KB** gzip) to **27.48 KB** minified (**8.10 KB** gzip) via route-based `React.lazy` splitting, lazy visualization loading, and manual vendor chunking (largest vendor chunk: `vendor-react` at **262.35 KB** minified).

### Performance Benchmarks (`benchmarks/latest-report.json`)

Measured on `win32 (x64)`, Node `v26.15.0`, `12th Gen Intel Core i5-1235U` (12 cores), `7,836 MB` RAM:

| Workload | `init` (med) | `add` (med) | `commit` (med / p95) | `checkout` (med) | Deduplication | Compression | Incremental Sync Reduction |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **100 files** | 15.35 ms | 439.20 ms | 31.66 / 38.19 ms | 53.22 ms | 2.97× | 4.61× | 82.1% |
| **1,000 files** | 34.17 ms | 8,727.33 ms | 60.64 / 97.83 ms | 706.90 ms | 3.00× | 4.69× | 82.4% |
| **10,000 files** | 55.99 ms | 105,218.45 ms | 202.36 / 202.36 ms | 7,155.85 ms | 3.00× | 4.73× | 82.3% |

- **1,000 Commits & 100 Branches:** Commit median `77.81 ms` (p95 `115.42 ms`), branch create median `25.29 ms` (p95 `37.42 ms`), checkout `80.73 ms`, peak RSS `85.1 MB`.

---

## Documentation Index

- [Architecture Overview](docs/ARCHITECTURE.md)
- [VCS Internals (CAS, Trees, Index, Diff, Merge)](docs/VCS-INTERNALS.md)
- [Remote Sync Protocol](docs/SYNC-PROTOCOL.md)
- [CLI Command Reference](docs/CLI-REFERENCE.md)
- [HTTP API Reference](docs/API-REFERENCE.md)
- [Recovery & Reliability](docs/RECOVERY.md)
- [Testing Strategy & Results](docs/TESTING.md)
- [Performance Benchmarks](docs/BENCHMARKS.md)
- [Deployment, HTTPS & Backups](docs/DEPLOYMENT.md)
- [Technical Interview Guide](docs/INTERVIEW-GUIDE.md)
- [Known Limitations](docs/KNOWN-LIMITATIONS.md)
- [Changelog](docs/CHANGELOG.md)
#   B r a n c h F o r g e  
 