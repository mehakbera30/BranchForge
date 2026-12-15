# Phase 14 — Docker Compose Deployment, CI & Architecture Review Guide

## 1. Multi-Service Container Architecture

- **`apps/api/Dockerfile`:** Production Node 22 Alpine image installing `@branchforge/api` workspace dependencies cleanly (`npm ci --omit=dev --workspace=@branchforge/api --include-workspace-root`), exposing port `4000`, storing object packs under `FORGE_STORAGE_ROOT=/data/storage`, and probing `GET /api/health`.
- **`apps/web/Dockerfile` & `apps/web/nginx.conf`:** Multi-stage build compiling the Vite React bundle into `dist/` and serving it via `nginx:1.27-alpine` on port `80` with SPA history fallback (`try_files $uri $uri/ /index.html`) and reverse proxying `/api/` to `http://api:4000/api/`.
- **`docker-compose.yml`:** Orchestrates `mongo` (`mongo:7` with healthcheck), `api` (`4000:4000`), and `web` (`8080:80`) backed by named volumes `branchforge_mongo_data` and `branchforge_storage_data`.

## 2. Continuous Integration (`.github/workflows/ci.yml`)

- Runs on push and pull request to `main`/`master` with Node.js 22:
  1. `npm ci`
  2. `npm test` (unit, integration, recovery, and benchmark verification)
  3. `npm run build` (production Vite bundle)
  4. `node benchmarks/run-benchmarks.js --sizes=100 --runs=2` (performance smoke benchmark)

## 3. Core Engineering & Interview Talking Points

1. **Content-Addressable Storage & Separation of Savings:** BranchForge computes SHA-256 over canonical `<type> <size>\0<body>` headers and separates *snapshot deduplication* (identical blobs shared across commits) from *per-object Zlib compression* on disk rather than conflating both into a single number.
2. **Atomic Persistence & Lock Recovery:** Index, refs, and loose objects use temp-file + `fs.rename` patterns plus PID/timestamp lockfiles (`withLock`) that reject active locks (`LockError`) while reclaiming dead-PID or stale `.lock` files.
3. **Compare-and-Swap (CAS) Ref Safety:** Remote `POST /sync/push` enforces `expectedOldHash` preconditions so concurrent pushes never silently overwrite a moving branch tip.
4. **Pure-JS Diff & Merge Engines:** Line-level Myers diff, LCS highlighting, and three-way merge with LCA commit discovery operate identically in Node CLI (`@branchforge/core`), Express server PR merge simulation (`apps/api`), and the browser conflict resolver (`ConflictResolver.jsx`).
5. **Observability via ForgeLens:** Every filesystem, hash, index, ref, and network step emits sanitized structured trace events (`events.jsonl` and SSE stream) without mutating underlying VCS semantics.
