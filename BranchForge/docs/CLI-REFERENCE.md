# BranchForge CLI Reference (`forge`)

Run directly via `node apps/cli/bin/forge.js <command>` or globally via `npm link --workspace=@branchforge/cli` (`forge <command>`).

Global option: `--json` emits machine-readable JSON output on all supported commands.

## Local Repository & Snapshots

| Command | Description |
| :--- | :--- |
| `forge init [dir]` | Initialize a `.forge/` repository (default branch `main` or `--branch <name>`) |
| `forge status` | Show current branch/HEAD, staged changes, unstaged changes, and untracked files |
| `forge add <paths...>` | Stage files, directories (`.`), or deletions into `.forge/index` |
| `forge commit -m "<msg>"` | Record a snapshot commit (`--allow-empty`, `--author "<Name <email>>"`) |
| `forge restore <paths...>` | Restore working tree files from index (`--staged` to unstage from HEAD) |
| `forge log` | Show commit history (`--graph`, `--all`, `--limit <n>`, `--oneline`) |
| `forge show <rev>` | Inspect commit metadata and diff against parent (`--algorithm myers|lcs`) |
| `forge diff` | Show working-tree vs index diff (`--staged`, `--algorithm myers|lcs`) |

## Branching, Merging & Tags

| Command | Description |
| :--- | :--- |
| `forge branch [name]` | List branches, create branch (`forge branch <name>`), rename (`-m <old> <new>`), delete (`-d` / `-D`), or compare (`--compare <a> <b>`) |
| `forge checkout <target>` | Switch branch or detached commit (`-b` to create, `-f` / `--force` to discard local conflicts) |
| `forge merge <branch>` | Fast-forward or 3-way merge (`--no-ff`, `--allow-unrelated`, `--continue`, `--abort`) |
| `forge tag [name] [target]` | List, create lightweight or annotated (`-a -m "<msg>"`), or delete (`-d`) tags |

## Inspection, Integrity & ForgeLens

| Command | Description |
| :--- | :--- |
| `forge inspect <hashPrefix>` | Inspect decoded `blob`, `tree`, `commit`, or `tag` object by hash or >=4-char prefix |
| `forge verify` | Verify SHA-256 hashes, Zlib streams, tree/commit/tag closure, refs, and index |
| `forge stats` | Report separate deduplication ratio, Zlib compression ratio, and object counts |
| `forge visualize` | Export (`--json`) or serve (`--serve --port 4100`) ForgeLens execution traces |

## Authentication & Remote Synchronization

| Command | Description |
| :--- | :--- |
| `forge login --url <origin>` | Authenticate and store a Personal Access Token in `~/.branchforge/credentials.json` (`-u`, `-p`, `--token`) |
| `forge logout --url <origin>` | Revoke stored CLI token and remove local credential entry |
| `forge remote add <name> <url>` | Register a remote repository (`-v` to list, `remove <name>` to remove) |
| `forge push [remote] [branch]` | Incremental push (`-f` / `--force` on non-protected branches) |
| `forge fetch [remote]` | Fetch remote refs and missing reachable objects |
| `forge pull [remote] [branch]` | Fetch remote updates and merge into the current branch |
| `forge clone <url> [dir]` | Clone a remote repository and check out its default branch |

## Exit Codes

- `0`: Success
- `1`: General / runtime error
- `2`: Invalid CLI usage or validation failure
- `3`: Not inside a BranchForge repository (`NOT_A_REPOSITORY`)
- `4`: Dirty worktree / merge conflict
