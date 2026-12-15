# BranchForge Remote Synchronization Protocol

BranchForge implements a custom HTTP+JSON incremental synchronization protocol (`packages/sync-protocol`, `packages/core/remotes/sync.js`, and `apps/api/src/controllers/syncController.js`).

## Endpoints

All endpoints are mounted under `/api/repos/:owner/:repo/sync`:

| Method & Path | Auth / Role | Purpose |
| :--- | :--- | :--- |
| `GET /refs` | Optional (`read`) | Advertises `defaultBranch`, `protectedBranches`, and all remote `refs` with SHA-256 targets |
| `POST /negotiate` | `read` (`fetch`/`clone`) or `write` (`push`) | Computes missing objects and creates/resumes a `TransferSession` for push |
| `POST /objects/batch` | `write` | Uploads up to 200 encoded objects per batch (`decodeAndVerifyTransferObject`) |
| `POST /push/commit` | `write` | Verifies object closure, checks fast-forward/protected branch rules, executes atomic CAS ref swap |
| `POST /abort` | `write` | Marks an active `TransferSession` as `aborted` |
| `POST /objects/fetch` | `read` | Streams requested objects (up to 200 per batch) encoded as `{ hash, type, encoding: 'base64', data }` |

## Push Flow & Resumable Sessions

1. **Ref Advertisement & Reachability:** Client fetches `/sync/refs` and collects reachable objects from `localTip` stopping at `remoteHaveHashes` (`collectReachableObjects`).
2. **Negotiation:** Client sends `candidateHashes` and optional `resumeSessionId` (persisted locally in `.forge/sync-state.json`).
   - Server checks `expiresAt`; expired sessions return `410 SESSION_EXPIRED` and client automatically starts a fresh negotiation.
   - Valid open/uploading sessions return only remaining `missingHashes` (`resumed: true`).
3. **Chunked Upload:** Client uploads batches (`chunkItems`, default 100/batch). Every object is decoded, hashed, and verified (`SHA-256`) before writing to `ServerRepoStorage` (with `maxObjectBytes` and `maxRepoBytes` enforcement). Duplicate batch uploads are idempotent.
4. **Closure Verification & Atomic CAS:** On `/sync/push/commit`, server runs `verifyObjectClosure(serverStore, newHash)` to guarantee zero dangling tree/parent/blob references, enforces `isFastForwardUpdate` (unless `force: true` on non-protected branches), and executes `compareAndSwapReference(repoId, refName, expectedOldHash, newHash)`.
5. **Cancellation & Bounded Retries:** Transient network / `502`/`503`/`504` responses retry up to `maxRetries` (default `2`) with backoff; `AbortSignal` cancellation immediately calls `/sync/abort` and clears `.forge/sync-state.json`.

## Fetch & Clone Flow

1. Client calls `POST /sync/negotiate` (`direction: 'fetch'`) with `wantHashes` and local `haveHashes`.
2. Server returns `missingHashes` via graph reachability traversal.
3. Client fetches batches via `POST /sync/objects/fetch`, verifies every object's SHA-256 hash on receipt, verifies full local closure (`verifyObjectClosure`), and atomically updates `.forge/refs/remotes/<remote>/<branch>`.
4. On `cloneRemote`, if transfer fails or is cancelled before completion, any newly created destination directory is cleaned up automatically.
