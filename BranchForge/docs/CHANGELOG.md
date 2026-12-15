# Changelog

## Phases 16–22 — Correctness, Real Data, Reliability, Scalability, E2E & Production Readiness

### Phase 16 — Critical Correctness & Build Fixes
- Fixed `apps/web/Dockerfile` and `apps/api/Dockerfile` to copy all workspace package manifests and required internal workspace sources (`@branchforge/shared`, `@branchforge/diff-engine`, etc.) for deterministic multi-stage Docker builds.
- Added `.dockerignore` excluding `node_modules`, build outputs, `.env`, `.forge/`, `.branchforge-storage`, and test artifacts.
- Fixed `packages/core/branches/checkout.js` so local working-tree and index changes (including unstaged deletions, unstaged edits, staged edits, staged deletions, and unrelated staged additions) are preserved when switching between branches with identical committed content (`HEAD[path] === target[path]`).
- Fixed `packages/core/branches/merge.js` via shared `packages/core/branches/pathSafety.js` (`detectMergeWorktreeCollisions`) to block untracked file overwrites and file-versus-directory collisions before working-tree mutation during both fast-forward and three-way merges, added pre-flight object verification and full transactional rollback (`HEAD`, `index`, branch refs, and files), and added regression coverage in `tests/unit/merge-safety.test.js`.
- Added prefix collision validation for file-to-directory / directory-to-file transitions, pre-mutation target object existence verification, and transactional rollback on mid-checkout failures (`tests/unit/checkout-correctness.test.js`).

### Phase 17 — Real Data & Frontend Functionality
- Removed automatic demo fallback from `DashboardPage.jsx` and implemented distinct states for loading, empty account, authenticated account, API failure (with retry), unauthenticated visitor, and explicit demo mode.
- Added backend contribution aggregation (`GET /api/activity/contributions`, `GET /api/users/:username/contributions`) in `apps/api/src/controllers/activityController.js` with timezone-aware (`Intl.DateTimeFormat`), permission-scoped daily counts, streaks, monthly activity, year filtering, and paginated activity feed, backed by MongoDB compound indexes.
- Implemented global pull request dashboard (`GET /api/pulls`, `GlobalPullRequestsPage.jsx`) supporting `created`, `assigned`, `review_requested`, `participating`, `merged`, and `closed` scopes, repository filter, search, pagination, review summaries, conflict indicators, comments, PR close/reopen, and permission-enforced merges.
- Centralized demonstration mode in `useWorkspaceStore.js` with an explicit persistent banner and `Exit Demo` action in `AppShell.jsx`, blocking live mutations while in demo mode.
- Added repository Settings & Collaborators management tab in `RepositoryPage.jsx` and automatic JWT refresh rotation in `apiClient.js`.

### Phase 18 — Reliability & Consistency
- Fixed Windows `EPERM` race on parallel `ObjectStore.writeObject` writes via in-process per-hash write coalescing (`_pendingWrites`), transient rename backoff in `writeFileAtomic`, and immutable CAS verification on concurrent creation.
- Added repository-level operation locking (`withRepoOperationLock` with `AsyncLocalStorage` re-entrancy), operation journaling (`beginOperationJournal` / `completeOperationJournal`), crash recovery (`recoverRepository`), and atomic local CAS ref updates (`compareAndSwapLocalRef`).
- Hardened `syncController.js` and `packages/core/remotes/sync.js` with `expiresAt` enforcement (`410 SESSION_EXPIRED`), transfer cancellation (`POST /sync/abort` + `AbortSignal`), resumable push persistence (`.forge/sync-state.json`), bounded retries, partial clone cleanup, and actionable recovery hints.

### Phase 19 — Performance & Scalability
- Implemented route-based `React.lazy` + `Suspense` splitting, lazy-loaded heavy repository visualizations (`CommitGraph`, `InsightsPage`, `PullRequestsPage`, `DiffViewer`, `ConflictResolver`), isolated `framer-motion` from the core entry path, configured manual vendor chunks in `vite.config.js`, and added `VirtualList` virtualization for large commit lists.
- Reduced initial entry JS chunk from `577.12 KB` minified (`171.01 KB` gzip) to `27.20 KB` minified (`7.97 KB` gzip), with all chunks under `300 KB`.
- Optimized `ServerRepoStorage.putObject` from $O(N^2)$ to $O(1)$ quota tracking via cached per-repo byte counters.
- Expanded `benchmarks/run-benchmarks.js` with 10,000-file (and optional `--stress` 50,000-file), 1,000-commit, 100-branch, binary file, checkout, and HTTP push/clone latency measurements plus JSON reporting (`benchmarks/latest-report.json`).

### Phase 20 — End-to-End Testing
- Added Playwright configuration (`playwright.config.js`) and comprehensive browser + CLI E2E test suite (`tests/e2e/branchforge.e2e.spec.js`), including full two-developer clean and merge-conflict workflows.

### Phase 21 — Production Readiness
- Added `validateApiConfig` in `apps/api/src/config/env.js` to block production startup on missing or weak secrets/CORS origins, plus `.env.production.example` and `docker-compose.prod.yml` (without public DB port exposure).
- Added `/api/health/live`, `/api/health/ready`, Nginx `/healthz`, structured JSON request logging with `X-Request-Id`, production `HttpOnly`/`Secure`/`SameSite` refresh cookie handling, graceful `SIGINT`/`SIGTERM` shutdown, and checksum-verified backup & restore scripts (`scripts/backup.mjs`, `scripts/restore-verify.mjs`).
- Updated `.github/workflows/ci.yml` to verify unit, integration, recovery, build, Playwright E2E, and Docker image builds.

### Phase 22 — Documentation & Recruiter Readiness
- Rewrote `README.md` with captured application screenshots, architecture diagram, measured test/benchmark results, and complete reference guides under `docs/`.
