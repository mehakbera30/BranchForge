# Phase 11 — Pull Requests, Inline Reviews, Issues & Conflict Resolver

## 1. Collaboration API (`collabController.js`)

- **Pull Requests:** Open PRs between branches, inspect live diffs + 3-way conflict analysis (`GET /pulls/:number`), submit reviews (`approved`, `changes_requested`, `commented`), and merge PRs atomically (`POST /pulls/:number/merge`) using `compareAndSwapReference`.
- **Conflict Resolution Validation:** Server rejects merging unresolved conflicts (`409 UNRESOLVED_CONFLICTS`) or submitted resolutions still containing conflict markers (`400 CONFLICT_MARKERS_REMAIN`).
- **Issues, Inline Comments & Notifications:** Full CRUD for repository issues, line-anchored PR comments (`filePath`, `lineNumber`), and author/owner notifications.

## 2. Review & Three-Panel Conflict Resolver UI

- **`DiffViewer.jsx`:** Unified & Split diff views, line numbers, collapsible file sections, `Mark as reviewed` state, and inline line comments.
- **`ConflictResolver.jsx`:** Three synchronized scroll panels (`Current version`, `Incoming version`, `Editable result`), conflict region navigation, `Accept Current` / `Accept Incoming` / `Accept Both`, live unresolved conflict count, `Abort Merge`, and gated `Complete Merge`.
