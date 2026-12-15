# Phase 12 — Analytics, Repository Time Machine & Tag Management

## 1. Tag Management (`packages/core/refs/tags.js`, `apps/cli/commands/tag.js`)

- **Lightweight & Annotated Tags:** `createTag` validates ref naming rules (`TAG_NAME_RE`, preventing leading/trailing `/`, `..`, and `.lock` suffixes) and writes either a direct commit hash reference under `refs/tags/<name>` (lightweight) or a full serialized `tag` object via `objectStore.writeTag` containing `object`, `type`, `tag`, `tagger`, `timestamp`, and `message` (annotated).
- **Listing & Deletion:** `listTags` resolves tag objects vs direct commit pointers and sorts alphabetically; `deleteTag` removes `refs/tags/<name>` safely.
- **CLI Commands:** `forge tag [name] [target] [-a|--annotated] [-m <message>] [-d|--delete]` supports both human-readable and `--json` output.

## 2. Storage Intelligence & Time Machine (`packages/core/repository/stats.js`, `InsightsPage.jsx`)

- **Separated Deduplication vs Zlib Compression Metrics:** `computeStoreMetrics(objectStore, branchTips)` walks all reachable commits across branch tips, sums `historicalLogicalBytes` across every commit snapshot (`flattenTree`), and separately computes:
  - **Content Deduplication (`deduplicationRatio` & `deduplicationSavedBytes`):** `historicalLogicalBytes` vs unique uncompressed `blob` bytes (`byTypeRawBytes.blob`).
  - **Zlib Compression (`compressionRatio` & `compressionSavedBytes`):** `uniqueRawBytes` across all object types (`blob`, `tree`, `commit`, `tag`) vs compressed `.forge/objects` bytes on disk (`compressedBytes`).
- **Activity & Latency:** Computes contributor commit counts (`contributors`), per-file change frequency (`fileFrequency`), and average instrumented CLI latency (`avgCommandLatencyMs`) from `.forge/logs/events.jsonl`.
- **API & Web UI:** `GET /api/repos/:owner/:repo/insights` returns `computeStoreMetrics` for live pushed repositories; `InsightsPage.jsx` renders Storage Intelligence charts (with an explicit `DEMO DATA` badge only in Demo Mode) and the **Repository Time Machine**, enabling `Browse Snapshot` at any historical commit or `Compare With Latest`.
