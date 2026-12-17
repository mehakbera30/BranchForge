# BranchForge

**BranchForge** is a distributed version control system built from scratch in JavaScript (ES6+ with npm workspaces), featuring:
- A custom content-addressable local engine (`@branchforge/core`) using SHA-256 + Zlib + atomic writes
- A cross-platform CLI (`forge`)
- An interactive repository hosting API (`@branchforge/api`) and developer workspace + **ForgeLens** engine visualizer (`@branchforge/web`)

> **Current Stage:** Phase 14 of 14 — Analytics & Repository Time Machine, Reliability & Benchmarks, Docker Compose deployment, CI workflows, and Interview Documentation (All 14 phases implemented).

## Monorepo Layout

```text
BranchForge/
  apps/
    cli/              # Commander.js CLI ("forge")
    api/              # Express + MongoDB repository hosting (Phase 06+)
    web/              # React + Vite + ForgeLens UI (Phase 08+)
  packages/
    core/             # Local VCS engine (objects, index, refs, filesystem, repository)
    shared/           # Constants, exit codes, structured error classes
    diff-engine/      # Myers & LCS diff algorithms (Phase 05)
    merge-engine/     # Three-way merge & conflict resolution (Phase 05)
    sync-protocol/    # Push/fetch/clone protocol (Phase 07)
    event-recorder/   # ForgeLens structured events (Phase 10)
  tests/
    unit/             # Unit tests (Vitest)
    integration/      # End-to-end CLI & workflow tests
  docs/               # Architecture notes & phase checklist
```

## Quick Start (Windows PowerShell)

```powershell
cd D:\CARE_CONNECT\BranchForge
npm install
npm test

# Run CLI directly without global install
node .\apps\cli\bin\forge.js --help

# Or link the `forge` command globally for local development
npm link --workspace=@branchforge/cli
forge init
forge status
```

## Documentation

- [Phase 01 Architecture & Concepts](docs/phase-01-architecture.md)
- [Phase 02 Object Types & Verification](docs/phase-02-object-storage.md)
- [Phase 03 Staging, Trees & Commits](docs/phase-03-staging-commits.md)
- [Phase 04 Branching & Checkout](docs/phase-04-branching-checkout.md)
- [Phase 05 Diff & Merge Algorithms](docs/phase-05-diff-merge.md)
- [Phase 06 Backend API & Access Control](docs/phase-06-backend-auth.md)
- [Phase 07 Remote Synchronization](docs/phase-07-remote-sync.md)
- [Phase 08 Repository Web Interface](docs/phase-08-web-interface.md)
- [Phase 09 Interactive Commit Graph](docs/phase-09-commit-graph.md)
- [Phase 10 ForgeLens Engine Visualizer](docs/phase-10-forgelens.md)
- [Phase 11 Pull Requests & Conflict Resolution](docs/phase-11-collaboration.md)
- [Phase 12 Analytics, Time Machine & Tags](docs/phase-12-analytics-time-machine.md)
- [Phase 13 Reliability, Recovery & Benchmarks](docs/phase-13-reliability-benchmarks.md)
- [Phase 14 Deployment, CI & Interview Guide](docs/phase-14-deployment-interview-guide.md)
- [Development Roadmap & Checklist](docs/checklist.md)
