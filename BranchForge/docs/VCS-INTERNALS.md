# BranchForge VCS Internals

## 1. Content-Addressable Object Store

Every object in BranchForge (`blob`, `tree`, `commit`, `tag`) is serialized into a canonical byte stream before hashing:

```text
"<type> <byteLength>\0<payloadBytes>"
```

- **Hash Function:** `SHA-256` (64-character lowercase hexadecimal digest).
- **Compression:** `zlib.deflate` applied *after* computing the SHA-256 digest so hashes remain deterministic regardless of zlib header/compression settings.
- **Fan-Out Layout:** `.forge/objects/<first-2-hex>/<remaining-62-hex>` avoids huge single-directory listings.
- **Deduplication:** `ObjectStore.writeObject` checks `exists(hash)` and coalesces in-flight concurrent writes for the same hash (`_pendingWrites`), skipping compression and disk I/O for identical content.
- **Atomic Persistence:** `writeFileAtomic` writes to `.tmp-<name>-<pid>-<rand>`, calls `fsync`, and renames into place (with bounded retry on transient Windows `EPERM`/`EBUSY` rename contention).

## 2. Object Formats

- **Blob:** Raw file bytes (`Buffer`), binary-safe (supports NUL bytes and 0-byte empty files).
- **Tree:** Deterministic sorted directory entries (`mode type hash name` per entry), enabling structural sharing: editing one file only creates new tree objects along the ancestor directory path to the root.
- **Commit:** Root `tree` hash, `parents` array (0 for root commit, 1 for normal commit, 2+ for merge commit), `author` (`Name <email>`), ISO-8601 `timestamp`, and commit `message`.
- **Tag:** Annotated tag referencing `object`, `type`, `tag` name, `tagger`, `timestamp`, and `message`.

## 3. Staging Index (`.forge/index`)

- JSON versioned table (`version: 1`) of POSIX-normalized paths sorted lexicographically (`{ path, mode, hash, size, mtimeMs }`).
- `stagePaths` writes blobs into `.forge/objects/` immediately on `forge add`, updates `.forge/index` atomically under `.forge/index.lock`, and records deletions for tracked paths missing on disk.

## 4. Branching, Checkout & Two-Tree Rules

- **Branches:** Files under `.forge/refs/heads/<name>` containing a 64-char SHA-256 commit hash.
- **HEAD:** `.forge/HEAD` holds either `ref: refs/heads/<branch>` or a detached 64-char commit hash.
- **Checkout (`packages/core/branches/checkout.js`):**
  1. Validates dirty worktree & path-type transitions (`file -> dir` and `dir -> file`) *before* touching any file.
  2. For paths where `HEAD[path] === target[path]` (and `!force`), checkout preserves local working tree and index state verbatim (unstaged deletions, unstaged modifications, staged modifications, staged deletions, and unrelated staged additions are never clobbered).
  3. Verifies target object existence prior to disk mutation, records an undo log + `.forge/journal.json`, and rolls back working tree + `index` + `HEAD` on mid-checkout I/O or corrupt-object failure.

## 5. Diff Algorithms (`packages/diff-engine`)

- **Myers Diff (`computeMyersDiff`):** $O((N + M)D)$ shortest-edit-script algorithm used by default for interactive diffs and PR reviews.
- **LCS Diff (`computeLcsDiff`):** $O(NM)$ dynamic programming longest common subsequence alternative selectable via `--algorithm lcs` or `diffBuffers(..., { algorithm: 'lcs' })`.
- **Binary Detection:** Buffers containing NUL bytes (`0x00`) or high non-printable byte ratios are flagged `binary: true` and skipped from line diffing.

## 6. Three-Way Merge (`packages/merge-engine`)

1. **LCA (`findCommonAncestor`):** BFS from both commit tips over parent links to find the nearest common ancestor (`mergeBase`).
2. **Fast-Forward:** When `mergeBase === HEAD` (and `--no-ff` is not set), the branch pointer advances directly.
3. **Three-Way Tree & Text Merge:** Compares `(base, ours, theirs)` per path:
   - Identical changes or single-side edits resolve cleanly.
   - Overlapping edits, `add-add` collisions, and `modify-delete` collisions emit conflict markers (`<<<<<<< current`, `=======`, `>>>>>>> incoming`) and persist `.forge/MERGE_HEAD`, `.forge/MERGE_MSG`, and `.forge/MERGE_CONFLICTS.json` until `forge merge --continue` or `forge merge --abort`.
