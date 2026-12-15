# BranchForge Testing Strategy & Results

BranchForge maintains multi-layer automated verification covering local engine units, Express API & Supertest integration, CLI subprocess workflows, crash recovery & sync reliability, performance benchmarks, and Playwright end-to-end browser + CLI collaboration.

## Test Suites

| Suite | Command | Scope | Measured Result |
| :--- | :--- | :--- | :--- |
| **Full Vitest Suite** | `npm test` | Unit + Integration + Recovery + CI Benchmark | **33 files, 92 tests passed** (0 failed, 0 skipped) |
| **Unit Tests** | `npm run test:unit` | Objects, staging, commits, checkout & merge safety, diff, merge, conflict resolver, verify, permissions, production config/backup | Included in full suite |
| **Integration Tests** | `npm run test:integration` | Real CLI subprocesses (`forge`), Supertest Express API, RBAC, sync protocol, ForgeLens telemetry, activity & global PRs | Included in full suite |
| **Recovery & Reliability** | `npx vitest run tests/recovery` | Stale locks, `.tmp-*` cleanup, interrupted operation journal recovery, parallel ObjectStore writes, local CAS ref updates | 4 tests passed |
| **Performance Smoke** | `npx vitest run tests/performance` | 100 & 1,000 file benchmark assertions | 1 test passed |
| **Playwright E2E** | `npm run test:e2e` | Real browser (Edge/Chromium) + production SPA (`apps/web/dist`) + live Express API + real `forge` CLI two-developer workflows + mobile responsiveness | **4 E2E workflows passed** |

## Key Coverage Highlights

- **Checkout & Merge Safety (`tests/unit/checkout-correctness.test.js`, `tests/unit/merge-safety.test.js`):** Unstaged deletions across identical branches, unstaged/staged edits, untracked file overwrites during fast-forward and three-way merges, file-to-directory and directory-to-file collisions, binary & empty files, detached HEAD, mid-operation corrupt-object rollback (`HEAD`, `index`, branch refs, and working tree preservation), and `merge --abort` restoration.
- **Sync Reliability (`tests/integration/sync-reliability-phase18.test.js`):** Concurrent pushes, `NON_FAST_FORWARD` & `CONCURRENT_REF_UPDATE` rejection with hints, simultaneous branch transfers, resumable push across server restart, duplicate batch idempotency, `410 SESSION_EXPIRED`, corrupt object rejection, `AbortController` + `/sync/abort` cancellation, object size limits, interrupted clone cleanup, and bounded retries.
- **Two-Developer E2E (`tests/e2e/branchforge.e2e.spec.js`):**
  1. Visitor dashboard, explicit demo mode isolation, API failure retry, registration, logout/login, JWT refresh rotation, and ForgeLens CLI JSON trace playback.
  2. Two-developer clean workflow (Developer A registers, creates repo, commits & pushes via CLI, inspects code/commits/insights/Time Machine, adds Developer B as collaborator; Developer B clones via CLI, branches, pushes feature branch, opens PR; Developer A reviews, comments, merges via `/pull-requests`; both pull & run `forge verify` to confirm identical `HEAD` hashes and file contents; private repository isolation and repository deletion).
  3. Two-developer merge conflict workflow resolved through the 3-panel browser `ConflictResolver`.
