# Phase 04 — Branching, Common Ancestors & Safe Checkout

## 1. Branch References & Operations

Branches live as plain 64-character SHA-256 commit pointer files under `.forge/refs/heads/<name>`, updated atomically under lock (`withLock` + `writeFileAtomic`).

- `forge branch` — list branches, highlighting the active branch or detached `HEAD`
- `forge branch <name> [startPoint]` — create a new branch
- `forge branch -d <name>` / `-D <name>` — safe delete (verifies `isAncestor(branchTip, HEAD)` unless `-D`)
- `forge branch -m <old> <new>` — rename a branch and keep `HEAD` synced if active
- `forge branch --compare <base> <target>` — compute merge base, ahead/behind commit counts, fast-forward eligibility, and file diffs

## 2. Lowest Common Ancestor (LCA)

`findCommonAncestor(objectStore, commitA, commitB)` runs BFS from both commits to record reachable ancestors and hop distances, filters out common ancestors strictly behind another common ancestor, and selects the closest LCA.

## 3. Dirty-Worktree Protection in `forge checkout`

Before writing or deleting any file on disk, `checkoutTarget` inspects every path that differs between `HEAD`, `.forge/index`, and the target commit tree:
- Blocks staged changes (`HEAD != index`) on affected paths
- Blocks unstaged modifications/deletions (`index != working`) on affected paths
- Blocks untracked files that would be overwritten by the target tree
- Preserves unrelated untracked files safely
- Allows explicit override with `--force`
