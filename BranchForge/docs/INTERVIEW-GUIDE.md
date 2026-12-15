# BranchForge Technical Interview Guide

This guide explains the engineering decisions, data structures, algorithms, complexity bounds, and trade-offs implemented directly in the BranchForge codebase.

## 1. Content-Addressable Object Store (`packages/core/objects/store.js`)

- **Data Structure:** Two-level directory fan-out (`.forge/objects/<2-hex>/<62-hex>`) mapping immutable `SHA-256` keys to `zlib.deflate`-compressed payloads (`"<type> <size>\0<bytes>"`).
- **Why hash before compression?** Different Zlib implementations or levels produce different compressed byte streams; hashing the canonical uncompressed header+payload guarantees global deduplication and deterministic tree/commit hashes.
- **Deduplication & Concurrency:**
  - `writeObject` is $O(1)$ amortized existence check (`fs.access`), skipping compression and writes on duplicate content.
  - Concurrent in-process writes for the same hash coalesce via `_pendingWrites` (`Map<hash, Promise>`), while cross-process races recover cleanly when the immutable object already verifies on disk.
- **Trade-off:** Loose object files avoid packfile complexity and enable $O(1)$ direct lookup/streaming, at the cost of higher inode count and per-file `fsync` overhead on Windows NTFS at 10,000+ objects.

## 2. Trees, Merkle DAG & Structural Sharing (`packages/core/commits/treeBuilder.js`)

- **Data Structure:** Directed Acyclic Graph (DAG) where commits point to parent commits and a root tree, and trees point to subtrees and blobs.
- **Complexity:** Building a tree from $F$ flat index entries sorted lexicographically runs in $O(F \log F)$ (or $O(F)$ over pre-sorted `.forge/index`). Modifying 1 file in a 10,000-file repository only writes 1 blob + $D$ trees along the directory depth $D$ (e.g., 2-4 trees) + 1 commit.

## 3. Staging Index (`.forge/index`) & Safe Checkout (`packages/core/branches/checkout.js`)

- **Staging Index:** Flat POSIX-sorted JSON array (`{ path, mode, hash, size, mtimeMs }`) updated under `.forge/index.lock` via `writeFileAtomic`.
- **Two-Tree Checkout Rules:**
  - Compares `(HEAD, Index, WorkingTree, Target)` per path in $O(F)$ time.
  - If `HEAD[p] === Target[p]` and `!force`, local working-tree and index edits (including unstaged deletions, unstaged edits, staged edits, staged deletions, and unrelated staged additions) are preserved.
  - Checks ancestor path prefixes (`file -> dir` and `dir -> file`) before disk mutation, verifies target object existence up front, and records an undo log + `.forge/journal.json` for atomic rollback if a corrupt object or I/O failure occurs mid-checkout.

## 4. Diff Algorithms (`packages/diff-engine`)

- **Myers Diff (`myers.js`):** Shortest edit script over $N$ and $M$ lines in $O((N+M)D)$ time and space, where $D$ is the edit distance. Fast for typical source diffs ($D \ll N+M$).
- **LCS Diff (`lcs.js`):** Dynamic programming Longest Common Subsequence in $O(NM)$ time, useful for deterministic comparison and educational visualization.

## 5. Three-Way Merge & LCA (`packages/core/branches/ancestors.js`, `packages/merge-engine`)

- **Lowest Common Ancestor (LCA):** BFS from both branch tips over parent pointers in $O(V + E)$ commit nodes.
- **Three-Way Merge:** Splits text into lines, runs Myers diff for `(Base -> Ours)` and `(Base -> Theirs)`, and merges non-overlapping hunks in $O(N)$ after diffing. Overlapping regions emit standard conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`) and persist `.forge/MERGE_HEAD` / `MERGE_CONFLICTS.json`.

## 6. Distributed Sync & Concurrency (`packages/sync-protocol`, `apps/api/src/controllers/syncController.js`)

- **Delta Negotiation:** BFS/DFS reachability from `wantHashes` stopping at `haveHashes` (`collectReachableObjects`) avoids resending shared history (measured ~82% byte reduction on incremental updates).
- **Optimistic Concurrency (CAS):** Remote branch pointers are updated via atomic Compare-And-Swap (`compareAndSwapReference`), rejecting stale or non-fast-forward pushes with `409` and actionable pull instructions.
- **Quota Accounting Optimization:** `ServerRepoStorage` caches per-repository byte usage in memory (`_usageCache`) after initial scan, turning batch uploads from $O(N^2)$ directory stats into $O(1)$ per object.
- **Frontend Bundle & List Scalability:** Route-level `React.lazy`, tab-level code splitting for heavy visualizations (`CommitGraph`, `DiffViewer`, `ConflictResolver`, `InsightsPage`), manual vendor chunking (keeping initial entry at 27.2 KB minified), and viewport virtualization (`VirtualList`) for large commit logs.
