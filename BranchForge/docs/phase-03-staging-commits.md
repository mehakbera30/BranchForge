# Phase 03 — Staging Index, Recursive Trees, Commits, Log & Restore

## 1. Staging Pipeline (`forge add`)

1. Path validation rejects `.forge/` and any path escaping repository root.
2. Working files are scanned respecting `.forgeignore`; file contents are hashed & written as `blob` objects (`ObjectStore.writeBlob`) with automatic deduplication.
3. Tracked files deleted on disk can be staged for removal via `forge add <deleted-file>` or `forge add .`.
4. `.forge/index` is updated atomically under an exclusive lock (`withLock`), sorted by POSIX path.

## 2. Recursive Tree Snapshots (`buildTreeFromIndex`)

Flat index paths (`src/utils/hash.js`) are grouped into an in-memory directory trie and serialized bottom-up into nested `tree` objects. Unchanged subdirectories automatically reuse existing `tree` hashes.

## 3. Commits, Reflog & Empty-Commit Protection

- `createCommit` compares the proposed `rootTreeHash` against `HEAD`'s `tree` and rejects accidental no-op commits (`EMPTY_COMMIT`) unless `--allow-empty` is passed.
- Branch refs (`refs/heads/<branch>`) and detached `HEAD` are updated atomically under lock, and every move is recorded in `.forge/logs/`.

## 4. History DAG & Restore

- `getCommitLog` performs a reverse-chronological priority traversal across multi-parent commit DAGs, computing ASCII lane prefixes for `forge log --graph`.
- `forge restore <file>` restores working files from the index; `forge restore --staged <file>` resets index entries back to `HEAD`.
