# BranchForge HTTP API Reference

Base prefix: `/api` (JSON request/response; `X-Request-Id` header returned on every response).

## Health & Readiness

- `GET /api/health` — Basic health summary (`storeKind`, `timestamp`)
- `GET /api/health/live` — Liveness probe (`status: 'live'`, `uptimeSec`)
- `GET /api/health/ready` — Readiness probe verifying MongoDB connectivity and writable `FORGE_STORAGE_ROOT` (`200` or `503`)

## Authentication & Tokens (`/api/auth`)

- `POST /api/auth/register` — Register user (`username`, `email`, `displayName`, `password`), returns JWT `accessToken` + `refreshToken` + `HttpOnly` refresh cookie
- `POST /api/auth/login` — Authenticate with username/email + password
- `POST /api/auth/cli/login` — Authenticate and issue a scoped Personal Access Token (`bfpat_...`)
- `POST /api/auth/refresh` — Rotate refresh token (accepts body `refreshToken` or `bf_refresh_token` cookie)
- `POST /api/auth/logout` — Revoke current session and clear refresh cookie
- `GET /api/auth/me` — Return authenticated user profile and scopes (requires auth)
- `GET /api/auth/sessions` / `DELETE /api/auth/sessions/:sessionId` — List and revoke active sessions
- `GET /api/auth/tokens` / `POST /api/auth/tokens` / `DELETE /api/auth/tokens/:tokenId` — Manage CLI Personal Access Tokens

## Repositories & Access Control (`/api/repos`)

- `GET /api/repos` — List public repositories and authenticated user's owned/member repositories (includes `role`)
- `POST /api/repos` — Create repository (`name`, `description`, `visibility`: `public` | `private`)
- `GET /api/repos/:owner/:repo` — Get repository details (permission-checked)
- `PATCH /api/repos/:owner/:repo` — Update metadata/visibility/defaultBranch/protectedBranches (`admin`)
- `DELETE /api/repos/:owner/:repo` — Permanently delete repository, metadata, and CAS storage (`owner`)
- `POST /api/repos/:owner/:repo/star` / `POST /api/repos/:owner/:repo/bookmark` — Toggle star/bookmark (`read`)
- `GET/PUT/DELETE /api/repos/:owner/:repo/members` — Manage collaborator roles (`viewer`, `contributor`, `maintainer`, `administrator`)

## Browsing, Commit DAG & Insights (`/api/repos/:owner/:repo`)

- `GET /branches` — List branches and tags with tip commit summaries
- `GET /commits?ref=<ref>&all=true&limit=50` — List commit history or multi-branch DAG
- `GET /compare?base=<ref>&target=<ref>` — Compute two-commit file diffs using `@branchforge/diff-engine`
- `GET /tree?ref=<ref>&path=<subpath>` — Browse directory tree entries and `README.md`
- `GET /blob?ref=<ref>&path=<filePath>` — Fetch UTF-8 text or binary metadata for a file
- `GET /insights` — Separate deduplication vs Zlib compression metrics, object counts, contributor stats

## Pull Requests, Reviews, Issues & Comments

- `GET /api/pulls?scope=all|created|assigned|review_requested|participating|merged|closed&repo=&q=&page=1&limit=15` — Global PR inbox across accessible repos with review summary, conflict indicators, and permission flags
- `GET /api/repos/:owner/:repo/pulls` / `POST /pulls` — List or open pull request (`assignees`, `reviewers`)
- `GET /api/repos/:owner/:repo/pulls/:number` / `PATCH /pulls/:number` — Inspect PR diff/conflicts/reviews/comments or update status (`open`/`closed`)
- `POST /api/repos/:owner/:repo/pulls/:number/reviews` — Submit review (`approved`, `changes_requested`, `commented`)
- `POST /api/repos/:owner/:repo/pulls/:number/merge` — Merge PR cleanly or with manual conflict `resolutions` (`maintainer`+)
- `GET/POST/PATCH /api/repos/:owner/:repo/issues` — Issue tracking
- `GET/POST /api/repos/:owner/:repo/comments` — PR inline line comments and general discussion comments
- `GET /api/notifications` / `POST /api/notifications/:id/read` — User notifications

## Contribution Activity & ForgeLens Telemetry

- `GET /api/activity/contributions?year=2026&tz=UTC&page=1&limit=15` — Timezone-aware, permission-scoped contribution heatmap, streaks, monthly breakdown, and paginated activity feed
- `GET /api/users/:username/contributions` — Public/visible contribution activity for `:username`
- `GET/POST /api/repos/:owner/:repo/events` & `GET /events/stream` — ForgeLens trace ingestion (secret-sanitized) and SSE stream
