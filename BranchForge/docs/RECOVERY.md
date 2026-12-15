# BranchForge Recovery & Reliability Architecture

## 1. Repository Operation Locking

Multi-step repository mutations (`add`, `commit`, `checkout`, `merge`, `branch`, `fetch`) acquire `.forge/operation.lock` via `withRepoOperationLock` (`packages/core/filesystem/journal.js`):

- Created exclusively with `O_CREAT | O_EXCL` (`'wx'`), recording `{ pid, operation, createdAt }`.
- Uses `AsyncLocalStorage` so nested calls inside a single operation (e.g., `mergeBranch` -> `createCommit`, `abortMerge` -> `checkoutTarget`) re-enter without self-deadlock while blocking concurrent operations with `LockError`.
- Stale locks whose owning PID is no longer alive and age exceeds `staleMs` (`30_000 ms`) are automatically reclaimed.

## 2. Operation Journaling & Crash Recovery

Critical metadata transitions (`commit`, `checkout`, `merge`) write `.forge/journal.json` atomically via `beginOperationJournal` before updating `.forge/HEAD`, `.forge/index`, or `.forge/refs/*`, and remove the journal on clean completion (`completeOperationJournal`).

Running `recoverRepository(startDir)` performs:
1. Live lock check (refuses recovery if another live process currently holds `.forge/operation.lock`).
2. Stale `.lock` file cleanup across `.forge/`.
3. Orphaned `.tmp-*` atomic-write artifact cleanup in `.forge/` and `.forge/objects/`.
4. Rollback of any interrupted `.forge/journal.json` snapshot (restoring `HEAD`, `index`, and pre-operation refs).

## 3. Checkout Rollback & Edge-Case Safety

`checkoutTarget` (`packages/core/branches/checkout.js`) protects against half-applied checkouts:
- Runs all dirty-worktree and path-prefix collision checks (`file -> dir`, `dir -> file`) before touching disk.
- Verifies target blob existence prior to modifying files.
- Snapshots modified/deleted working files in an in-memory undo log; if a corrupt blob (`CORRUPT_OBJECT`) or I/O error occurs mid-checkout, working files, `.forge/index`, and `.forge/HEAD` are rolled back atomically.

## 4. Local & Remote Atomic Reference Updates

- **Local CAS:** `compareAndSwapLocalRef` locks `<ref>.lock`, verifies `currentHash === expectedOldHash`, and writes atomically.
- **Remote CAS:** `store.compareAndSwapReference` executes an atomic MongoDB `findOneAndUpdate({ repositoryId, name, targetHash: expectedOldHash })` (or unique-index insert for unborn branches), returning `409 CONCURRENT_REF_UPDATE` or `409 NON_FAST_FORWARD` with actionable recovery hints (`forge pull origin <branch>`).

## 5. Resumable & Bounded Remote Sync

- In-progress push sessions persist `{ sessionId, ref, newHash }` in `.forge/sync-state.json`.
- Interrupted pushes resume against the server's `TransferSession` (`POST /sync/negotiate` with `resumeSessionId`) without re-uploading already-received objects.
- Expired sessions (`410 SESSION_EXPIRED`) are discarded and transparently re-negotiated; client `AbortSignal` triggers `POST /sync/abort`.
- Transient network/`502`/`503`/`504` failures use bounded retries (`maxRetries = 2`).
