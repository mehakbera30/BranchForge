# BranchForge System Architecture

## High-Level Topology

BranchForge is an ES6+ JavaScript monorepo structured with npm workspaces across three applications and six shared domain packages:

```text
+-------------------------------------------------------------------------+
|                            Developer Machine                            |
|                                                                         |
|  +------------------+        +---------------------------------------+  |
|  | apps/cli (forge) | -----> | packages/core (Local VCS Engine)      |  |
|  +------------------+        |  - objects/  (SHA-256 + Zlib CAS)     |  |
|                              |  - index/    (.forge/index)           |  |
|                              |  - commits/  (Tree trie & DAG)        |  |
|                              |  - branches/ (Checkout, merge, LCA)   |  |
|                              |  - refs/     (HEAD, branches, tags)   |  |
|                              |  - filesystem/ (Locks, journal, walk) |  |
|                              +---------------------------------------+  |
|                                       |                    |            |
|  @branchforge/diff-engine  <----------+                    v            |
|  @branchforge/merge-engine <----------+       @branchforge/event-recorder
|  @branchforge/sync-protocol <---------+                    |            |
+---------------------------------------|--------------------|------------+
                                        | HTTP/JSON          | SSE/JSON
                                        v                    v
+-------------------------------------------------------------------------+
|                       Docker / Production Stack                         |
|                                                                         |
|  +-----------------------+    /api/*     +---------------------------+  |
|  | apps/web (Nginx +     | ------------> | apps/api (Express 4)      |  |
|  | React 19 + Vite SPA)  |               |  - Auth (JWT + PAT)       |  |
|  +-----------------------+               |  - RBAC & Visibility      |  |
|                                          |  - Sync & CAS Storage     |  |
|                                          |  - PRs, Reviews, Activity |  |
|                                          +---------------------------+  |
|                                             |                     |     |
|                                             v                     v     |
|                                     +--------------+    +------------+  |
|                                     |  MongoDB 7   |    | ObjectVol  |  |
|                                     | (Metadata,   |    | (/data/    |  |
|                                     |  Refs, PRs)  |    |  storage)  |  |
|                                     +--------------+    +------------+  |
+-------------------------------------------------------------------------+
```

## Workspace Packages

| Workspace | Package Name | Responsibility |
| :--- | :--- | :--- |
| `apps/cli` | `@branchforge/cli` | Commander.js `forge` binary (`init`, `add`, `commit`, `status`, `branch`, `checkout`, `merge`, `diff`, `log`, `restore`, `tag`, `stats`, `verify`, `inspect`, `remote`, `push`, `fetch`, `pull`, `clone`, `visualize`) |
| `apps/api` | `@branchforge/api` | Express REST API, JWT & PAT auth, RBAC permissions, CAS server storage, resumable sync, PR/review/issue/comment APIs, contribution aggregation, health probes |
| `apps/web` | `@branchforge/web` | React 19 + Vite + Tailwind CSS v4 + TanStack Query + Zustand UI, Commit DAG visualizer, ForgeLens, DiffViewer, ConflictResolver, Time Machine |
| `packages/core` | `@branchforge/core` | Content-addressable object store, staging index, commit DAG, branch/checkout/merge algorithms, operation locks & journaling, remote sync client |
| `packages/diff-engine` | `@branchforge/diff-engine` | Myers $O((N+M)D)$ and LCS $O(NM)$ line diff algorithms, binary detection, unified & split hunk builders |
| `packages/merge-engine` | `@branchforge/merge-engine` | Three-way line merge with conflict markers (`<<<<<<<` / `=======` / `>>>>>>>`) and recursive tree merging |
| `packages/sync-protocol` | `@branchforge/sync-protocol` | Reachable object closure collection, fast-forward DAG verification, base64 object framing with SHA-256 verification |
| `packages/event-recorder` | `@branchforge/event-recorder` | Structured ForgeLens execution trace recorder and secret redaction/sanitization |
| `packages/shared` | `@branchforge/shared` | Repository constants, exit codes, and typed error classes (`BranchForgeError`, `LockError`, `CorruptObjectError`, `NotARepositoryError`) |

## Storage & Data Separation

- **Local repositories** store all state under `.forge/`:
  - `.forge/objects/<hh>/<62-hex>`: immutable Zlib-compressed CAS objects
  - `.forge/index`: POSIX-sorted staging table (`.forge/index.lock` during updates)
  - `.forge/HEAD`: symbolic ref (`ref: refs/heads/<branch>`) or detached 64-char SHA-256 commit hash
  - `.forge/refs/{heads,remotes,tags}/*`: branch, remote-tracking, and tag pointers
  - `.forge/logs/{HEAD,refs/heads/*,events.jsonl}`: reflog and ForgeLens trace history
  - `.forge/operation.lock` & `.forge/journal.json`: concurrency control and crash recovery
- **Hosted repositories** separate metadata from immutable objects:
  - **MongoDB** (`Users`, `Sessions`, `AccessTokens`, `Repositories`, `RepositoryMembers`, `References`, `TransferSessions`, `PullRequests`, `Reviews`, `Issues`, `Comments`, `Notifications`, `ActivityLogs`)
  - **Filesystem CAS** (`<FORGE_STORAGE_ROOT>/repos/<repoId>/objects/<hh>/<rest>`) managed by `ServerRepoStorage` with per-object and per-repository byte quotas.
