# Phase 06 — Backend API, MongoDB Models & Access Control

## 1. Metadata vs. Immutable CAS Storage

- **MongoDB (`apps/api/src/models/`)** stores structured metadata across 13 collections: `Users`, `Repositories`, `RepositoryMembers`, `References`, `PullRequests`, `Reviews`, `Issues`, `Comments`, `Notifications`, `ActivityLogs`, `AccessTokens`, `Sessions`, and `TransferSessions`.
- **CAS Filesystem Store (`ServerRepoStorage`)** stores immutable compressed objects under `<storageRoot>/repos/<repoId>/objects` with strict path confinement, idempotent writes, per-object size limits, and per-repo quotas. File contents are never duplicated in MongoDB or executed on the server.

## 2. Authentication, Sessions & Personal Tokens

- Passwords hashed with `bcryptjs` (cost 10).
- Short-lived JWT access tokens carry `sub`, `username`, and `sid` (session ID), allowing instant session revocation on `/api/auth/logout` or `/api/auth/sessions/:id`.
- Refresh tokens are 48-byte CSPRNG secrets stored as SHA-256 hashes in `Sessions` and rotated on every `/api/auth/refresh`.
- Personal Access Tokens (`bf_pat_...`) are SHA-256 hashed in `AccessTokens` and issued via `/api/auth/tokens` or `/api/auth/cli/login`.

## 3. Repository Role Hierarchy

`viewer (1)` < `contributor (2)` < `maintainer (3)` < `administrator (4)` < `owner (5)`.
Private repositories return `401` to unauthenticated callers and `404` to non-members to prevent private repository enumeration. Archived repositories block writes while preserving reads and administrative actions.
