# Phase 08 — Repository Web Interface (`@branchforge/web`)

## 1. Developer Workspace Layout (`AppShell.jsx`)

- **Top Navigation:** Collapsible sidebar toggle, global breadcrumbs, `Ctrl+K` command palette trigger, `New Repo` modal trigger, dark/light theme toggle, and authentication controls.
- **Theme System (`src/styles/index.css`):** Exact charcoal palette (`#090C10` Midnight, `#0D1117` Charcoal, `#111820` Deep Slate, `#161E29` Slate, `#263241` Border, `#2DD4BF` Teal accent, `#818CF8` Indigo secondary) plus light theme toggle and `prefers-reduced-motion` support.
- **Native Accessibility (`modern-web-guidance`):** Command Palette and Create Repository modals use native `<dialog>` `showModal()` with scroll containment (`overscroll-behavior: contain`); copy controls use `type="button"` with external `role="status"` live announcements.

## 2. Pages & Live API Integration

- **Landing Page (`/`):** Value proposition, animated commit DAG preview, CLI quickstart snippet, and capabilities grid.
- **Dashboard (`/dashboard`):** Queries live `/api/repos` via TanStack Query and falls back to clearly badged `DEMO DATA` when offline.
- **Repository Browser (`/repo/:owner/:repo` and `/repo/demo/:owner/:repo`):** Browse folders/files, view `README.md` and source blobs, switch branches, inspect commit metadata in the right inspector, and copy clone commands.
