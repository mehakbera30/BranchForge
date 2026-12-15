# Phase 09 — Interactive Commit Graph & Two-Commit Comparison

## 1. Left-to-Right Topological DAG Layout (`dagLayout.js`)

- Assigns X columns via longest-path topological relaxation (`col[child] >= col[parent] + 1`), ensuring parents always sit strictly to the left of children regardless of clock skew.
- Assigns Y lanes per column without collisions, keeping first-parent chains continuous on the same horizontal lane and coloring parallel branches distinctly.

## 2. Interactive Exploration (`CommitGraph.jsx`)

- **Filtering:** Real-time filtering by branch ref, author substring, commit hash/message search, and date range.
- **Pan, Zoom & Lineage Highlighting:** Pointer drag panning, zoom controls, and BFS ancestor (Indigo) / descendant (Green) highlighting on click while dimming unrelated nodes.
- **History Replay:** Chronological playback (`Play`/`Pause`, `Prev`, `Next`, `0.5×`/`1×`/`2×`) stepping forward from root commits.
- **Two-Commit Comparison:** Powered by `GET /api/repos/:owner/:repo/compare` on hosted repositories and `@branchforge/diff-engine` in Demo Mode.
