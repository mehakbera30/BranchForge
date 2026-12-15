# Phase 07 — Remote Synchronization Protocol & CLI Remotes

## 1. 7-Step Push Protocol (`@branchforge/sync-protocol` + `syncController.js`)

1. **Authenticate & Authorize:** Verify Bearer JWT/PAT and check `write` (or `push_protected` for protected branches).
2. **Read Remote Tips:** Fetch remote refs (`GET /sync/refs`) and record `expectedOldHash`.
3. **Incremental History Comparison:** Client runs `collectReachableObjects(localStore, [localTip], remoteHaveHashes)` in dependency order (`blob` -> `tree` -> `commit` -> `tag`) and negotiates missing objects via `POST /sync/negotiate` (creating a resumable `TransferSession`).
4. **Batched Upload:** Missing objects are uploaded in fixed batches (`POST /sync/objects/batch`) with progress callbacks and resume support (`resumeSessionId`).
5. **Integrity & Reachability Verification:** Receiver recomputes SHA-256 on every transferred object and runs `verifyObjectClosure` across the full DAG before updating any ref.
6. **Non-FF & Atomic CAS:** Rejects non-fast-forward updates (`409 NON_FAST_FORWARD`) and protected-branch force pushes (`403 PROTECTED_BRANCH_FORCE_DENIED`), then performs an atomic Compare-And-Swap (`compareAndSwapReference`) rejecting concurrent updates (`409 CONCURRENT_REF_UPDATE`).
7. **Measured Statistics:** Returns `objectsTransferred`, `reusedObjects`, `bytesTransferred`, and `durationMs`.

## 2. Fetch, Pull & Clone

- `forge fetch origin`: Downloads incremental missing objects, verifies closure, and updates `.forge/refs/remotes/origin/*` and tags.
- `forge pull origin main`: Runs `fetchRemote` followed by `mergeBranch` against `refs/remotes/origin/main`.
- `forge clone <url> [dir]`: Initializes repository with the remote's `defaultBranch`, configures `origin`, fetches objects, and checks out the default branch.
