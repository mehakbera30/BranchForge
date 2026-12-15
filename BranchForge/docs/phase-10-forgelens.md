# Phase 10 — ForgeLens Engine Visualizer

## 1. Engine Instrumentation (`@branchforge/event-recorder`)

- Core operations (`stagePaths`, `createCommit`) record structured stage traces (`operationId`, `repositoryId`, `command`, `timestamp`, `durationMs`, `beforeState`, `afterState`, `hashes`, `filesProcessed`, `objectsReused`, `newObjects`, `bytesSaved`, `outcome`) into `.forge/logs/events.jsonl`.
- Normal CLI commands never block or fail if no visualizer bridge is running.
- Secret redaction (`redactSecrets`, `sanitizePath`) strips tokens/passwords and masks sensitive paths (`.env`, keys, credentials) unless explicit consent is granted.

## 2. Local Bridge & API Telemetry

- `forge visualize` displays recent operation traces (or `--json` exports them for UI loading).
- `forge visualize --serve --port 4100` starts a local HTTP + SSE bridge (`GET /events`, `GET /events/stream`).
- Hosting API exposes `POST/GET /api/repos/:owner/:repo/events` and `GET /api/repos/:owner/:repo/events/stream` (SSE).

## 3. Interactive Visualizer UI (`/forgelens`)

- Step-by-step playback (`Previous`, `Play/Pause`, `Next`, `Replay`, `0.5×`–`4×` speed).
- Highlights **NEW** (Teal) vs **REUSED** (Green) blobs/trees/commits, compares `Before` vs `After` HEAD state, and displays the `Operation | Status | Duration` timeline table.
