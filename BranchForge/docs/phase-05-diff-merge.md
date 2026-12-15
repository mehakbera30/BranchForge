# Phase 05 — Diff and Merge Algorithms

## 1. Diff Engine (`@branchforge/diff-engine`)

- **LCS Diff (`computeLcsDiff`):** $O(N \cdot M)$ dynamic programming table for small inputs and educational comparison.
- **Myers Diff (`computeMyersDiff`):** $O((N + M) \cdot D)$ greedy Shortest Edit Script (SES) with trace backtracking for scalable text diffs.
- **Unified & Split Views (`buildDiffHunks`, `buildSplitRows`):** Contextual hunks (`-U <lines>`) and paired side-by-side rows.
- **Safeguards:** NUL-byte binary detection (`Binary files differ`) and configurable 1 MiB large-file fallback limit (`DEFAULT_MAX_DIFF_BYTES`).

## 2. Merge Engine (`@branchforge/merge-engine`)

- **Three-Way Text Merge (`mergeTextThreeWay`):** Anchors `(base, current)` and `(base, incoming)` Myers edit chunks on base line coordinates. Non-overlapping and identical edits merge automatically; overlapping edits emit `<<<<<<<`, `=======`, `>>>>>>>` conflict markers.
- **Tree Merge (`mergeTreesThreeWay`):** Handles fast-forward updates, clean 3-way commits, overlapping content conflicts, `add-add` conflicts, `modify-delete` conflicts, and binary conflicts without silently discarding any side.
- **Conflict Lifecycle:** Stores `.forge/MERGE_HEAD`, `.forge/MERGE_MSG`, and `.forge/MERGE_CONFLICTS.json`; supports `forge merge --abort` and `forge merge --continue` (blocking until all conflict markers are removed and resolved files are staged).
