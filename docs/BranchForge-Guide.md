# BranchForge | From first commit to merged change

[Open BranchForge](https://branchforge-lime.vercel.app/) · [Source](https://github.com/mehakbera30/BranchForge) · [Command reference](#command-reference) · [Troubleshooting](#troubleshooting)

BranchForge tracks file snapshots, branches and merges in a local `.forge` directory. The website hosts shared repositories and pull requests. Use Git to update the BranchForge application itself. Use Forge to publish projects inside BranchForge.

## Publish a project from Windows

1. Sign in or create an account. If asked, enter the newest code delivered to your email.
2. Choose **New Repo**, name it `hello-forge`, select **Private** and create it empty. Leave the default branch as `main`.
3. Install the CLI from the application checkout. This example assumes Node.js 24, Git and a folder named `D:\BranchForge`. Skip cloning if the checkout already exists.

~~~powershell
git clone https://github.com/mehakbera30/BranchForge.git D:\BranchForge
Set-Location D:\BranchForge
npm ci
~~~

### Connect to the hosted service

Run this block once per PowerShell session. The examples below use the function `forge`. If that name is already in use, choose another name for the function and use it throughout.

~~~powershell
function forge { node 'D:\BranchForge\apps\cli\bin\forge.js' @args }
$server = 'https://branchforge-api-mehakbera30.onrender.com'
$owner = Read-Host 'BranchForge username'
$url = "$server/$owner/hello-forge"
forge login --url $server --username $owner
~~~

Enter your password at the prompt. Keep credentials out of shell history. For an existing project, copy only the URL from **Code** when adding a remote. Omit the words `forge clone` and any angle brackets.

### Make the first commit

Use an empty project directory. Adding the remote before committing lets Forge look up the saved username for the server.

~~~powershell
New-Item -ItemType Directory -Path D:\hello-forge -ErrorAction Stop
Set-Location D:\hello-forge
forge init -b main
forge remote add origin $url
forge remote -v
Set-Content README.md '# Hello Forge'
forge add README.md
forge status
forge commit -m 'Introduce the project'
forge push origin main
forge verify
~~~

Stop on any error. After the push, refresh **Files** and open README.md. Compare the latest hash under **Commits** with `forge log`. The author comes from the explicit author flag, environment settings, repository profile or saved origin account, in that order. A saved account supplies a no-reply address. Existing history stays unchanged.

## Review and merge a change

~~~powershell
forge checkout -b add-usage
Add-Content README.md 'Run forge status to inspect changes.'
forge diff
forge add README.md
forge commit -m 'Document the status command'
forge push origin add-usage
~~~

1. Open **Pull Requests → New Pull Request**. Choose `add-usage` as the source and `main` as the target. Enter a title and click **Open** once.
2. If a request already connects those branches, open the existing one. Further commits pushed to the source branch update the comparison.
3. Check the changed paths and added lines. Choose **Unified** for a single list or **Split** for side-by-side review. Mark files reviewed after reading the changes.
4. With merge permission, choose **Merge Pull Request**. Wait for **Merged** and the new commit hash. If the page stops updating, refresh the PR list before submitting again.
5. Update your working copy.

~~~powershell
forge checkout main
forge pull origin main
Get-Content README.md
forge verify
~~~

### Resolve a conflict

The current version belongs to the target branch. The incoming version belongs to the source. Compare each region in the resolver. Use **Accept Current**, **Accept Incoming** or **Accept Both**, then edit the result to remove duplicate text. Clear every conflict marker. Review the complete file before choosing **Complete Merge**. The green ready message means the edits are prepared. The **Merged** badge and target commit confirm the save.

### Check a fresh copy

~~~powershell
Set-Location D:\
forge clone $url hello-forge-copy
Set-Location D:\hello-forge-copy
forge status
forge log
forge verify
~~~

Expect a clean working tree, the merged README and successful verification. A log follows the selected branch's ancestry. Verification may count more commits across other branches.

# Repository workbench
Use the workbench to answer three questions. What changed, who changed it, and what did the project look like then?

## Find a commit
1. Open Repositories, search by project name and select it. On desktop, use the left explorer to switch projects or expand directories.
2. Under Commits, search by message or hash. Use the author filter to narrow results. All branches includes other branch tips. Choose the branch in the top selector and select its name in the history filter to narrow the list.
3. Select a row. Use the arrows to step through matches. Copy the hash for forge inspect. On smaller screens the details sit below the list.
4. Expand a changed file. Green means insertions, red means deletions. Merge commits use the first parent. The initial commit compares against an empty tree.

## Explore a snapshot
- Choose Browse snapshot to open files at that commit. Return to the branch selector to resume browsing the latest version.
- In Files, open a folder or file and follow local README links. Download ZIP exports the selected snapshot without version history. Use forge clone for an editable repository with history.
- Commit Graph lets you inspect ancestry and compare two revisions. Insights shows measured storage information. Branches lists available tips.


# Profiles and access
## Organize your workspace
1. Open Overview to see recent activity, commits, pull requests and the contribution calendar. Calendar days use UTC and include pushes, repository updates and pull requests.
2. Open a repository and use Star or Pin. Check Saved on the desktop overview. Use Ctrl+K to search accessible repositories.
3. Use the account menu to edit your profile and crop an avatar. Open another user's profile to follow their public activity. Use the bell to check recent notifications.

## Invite a collaborator
1. As an owner or administrator, open the repository → Settings → Collaborators.
2. Enter an existing username. Choose viewer for read access, contributor for contributions or maintainer for project maintenance. Only an owner can assign administrator.
3. Choose Add or update. Confirm that the entry appears. Use Edit to change a role or Remove to revoke access.
4. To change visibility, choose Private or Public and select Save changes. Check the repository while signed out before sharing it. Public access exposes published content and its history.

# ForgeLens
Follow one operation from the CLI into the visualizer. Use a local repository where you have already committed a change.

## Replay a trace
~~~powershell
forge visualize --json -n 5
~~~

1. Copy the JSON output only. Check it for sensitive paths before sharing.
2. Open Visualizer → Load CLI Trace. Paste the JSON and load it.
3. Select the recorded operation and choose Replay. Inspect the stages, file counts, reused objects and elapsed time. Check the before and after HEAD values.

## Watch local operations
~~~powershell
forge visualize --serve --port 4100
~~~

Leave this terminal running. On the same machine open the local Visualizer, enter http://127.0.0.1:4100 as the bridge URL and choose Connect Bridge. Perform a commit in another terminal. Stop the bridge with Ctrl+C. If the browser blocks the local connection, use JSON import.

## Read storage metrics
Run forge stats in the repository. Reuse means identical content was stored once. Compression measures how much space the stored content saves after encoding. Run forge verify separately to check stored object integrity.


# Troubleshooting

| Symptom | Next check |
|---|---|
| Git reports a missing repository | Run Git in the application checkout. A Forge project stores its history in `.forge`. |
| Invalid remote URL | Pass only the server URL followed by the owner and project. Check `forge remote -v`. |
| A PR number returns 404 | Check the selected repository and list its requests. Pushing a branch does not open a PR. |
| A push takes several seconds | Keep the terminal open until it reports the remote hash. Check the server and branch before retrying. |
| Login works but a private project is inaccessible | Verify the account, server origin and assigned repository role. |
| The CLI reports a missing transfer session | Confirm the deployed API is current and the credentials match the remote. Keep the local commit and retry without force. |

## Production notes

The web client runs on Vercel. The API runs on Render. MongoDB stores completed objects and repository metadata. Incomplete chunk uploads use temporary storage. Check [API readiness](https://branchforge-api-mehakbera30.onrender.com/api/ready) for `ok: true` and `objectStore: mongo`. A fresh clone followed by verification checks that the stored objects can actually be retrieved.

# Command reference

Examples use the hosted API. Replace USER and sample project names with your own values. The CLI defaults to localhost if you omit the server URL at login. Run `forge help <command>` for the installed version. Angle brackets indicate required arguments and square brackets indicate optional arguments.

## forge init

Initialize a new local BranchForge repository (.forge/)

Use a new folder for a first experiment. This creates the hidden .forge directory.

~~~powershell
forge init -b main
~~~

~~~text
Usage: forge init [options] [directory]

Initialize a new local BranchForge repository (.forge/)

Arguments:
  directory            Target directory to initialize (default: ".")

Options:
  -b, --branch <name>  Name for the initial default branch (default: "main")
  -h, --help           display help for command
~~~

## forge status

Show working tree, staging index, and branch status



~~~powershell
forge status --ignored
~~~

~~~text
Usage: forge status [options]

Show working tree, staging index, and branch status

Options:
  --ignored   Include files matched by .forgeignore (default: false)
  -h, --help  display help for command
~~~

## forge add

Stage files and deletions into the index for the next commit

Use explicit paths to avoid staging credentials. Review forge diff --staged before committing.

~~~powershell
forge add README.md
~~~

~~~text
Usage: forge add [options] <paths...>

Stage files and deletions into the index for the next commit

Arguments:
  paths       File or directory paths to stage (use "." for all)

Options:
  -h, --help  display help for command
~~~

## forge commit

Record staged snapshot as a new commit in the repository DAG



~~~powershell
forge commit -m "Add setup instructions"
~~~

~~~text
Usage: forge commit [options]

Record staged snapshot as a new commit in the repository DAG

Options:
  -m, --message <message>  Commit message describing the snapshot
  -a, --author <author>    Override commit author (e.g. "Name <email>")
  --allow-empty            Allow creating a commit with the same tree as HEAD
                           (default: false)
  -h, --help               display help for command
~~~

## forge log

Show commit history reachable from HEAD or a target revision



~~~powershell
forge log --graph -n 10
~~~

~~~text
Usage: forge log [options] [revision]

Show commit history reachable from HEAD or a target revision

Arguments:
  revision             Starting branch, tag, or commit hash (default: "HEAD")

Options:
  -n, --limit <count>  Maximum number of commits to display (default: "50")
  --graph              Draw an ASCII commit DAG alongside the history (default:
                       false)
  -h, --help           display help for command
~~~

## forge restore

Restore working tree files from index, or unstage index changes (--staged)

The example keeps your edits and unstages the file. Without --staged, restore overwrites working edits with the indexed version.

~~~powershell
forge restore --staged README.md
~~~

~~~text
Usage: forge restore [options] <paths...>

Restore working tree files from index, or unstage index changes (--staged)

Arguments:
  paths       File or directory paths to restore

Options:
  --staged    Restore staging index entries back to HEAD (default: false)
  -h, --help  display help for command
~~~

## forge branch

List, create, rename, compare, or delete local branches

Create with forge branch docs. Switch with forge checkout docs. Use -d only after merging. -D can lose unmerged work.

~~~powershell
forge branch --compare main docs
~~~

~~~text
Usage: forge branch [options] [name] [target]

List, create, rename, compare, or delete local branches

Arguments:
  name                Branch name to create (or old name with -m / base with
                      --compare)
  target              Start point commit/branch, new name with -m, or target
                      with --compare

Options:
  -d, --delete        Safely delete a merged branch (default: false)
  -D, --force-delete  Force delete a branch even if unmerged (default: false)
  -m, --move          Rename a branch (<old> <new>) (default: false)
  --compare           Compare two branches (<base> <target>) (default: false)
  -h, --help          display help for command
~~~

## forge checkout

Switch branches, create and switch (-b), or inspect a commit (detached HEAD)

Run status first. Force checkout can discard local edits.

~~~powershell
forge checkout -b docs
~~~

~~~text
Usage: forge checkout [options] <target> [startPoint]

Switch branches, create and switch (-b), or inspect a commit (detached HEAD)

Arguments:
  target        Branch name, tag name, or commit hash/prefix
  startPoint    Base revision when creating a new branch with -b (default:
                "HEAD")

Options:
  -b, --branch  Create the branch before switching to it (default: false)
  -f, --force   Force checkout, discarding conflicting local modifications
                (default: false)
  -h, --help    display help for command
~~~

## forge diff

Show changes between index and working tree, or HEAD and index (--staged)



~~~powershell
forge diff --staged --split
~~~

~~~text
Usage: forge diff [options] [paths...]

Show changes between index and working tree, or HEAD and index (--staged)

Arguments:
  paths                  Optional path filters

Options:
  --staged               Compare staged index against HEAD (default: false)
  --algorithm <name>     Diff algorithm to use: myers or lcs (default: "myers")
  --split                Render side-by-side split view (default: false)
  -U, --context <lines>  Number of unchanged context lines (default: "3")
  -h, --help             display help for command
~~~

## forge show

Show commit metadata and diff introduced by a commit



~~~powershell
forge show HEAD
~~~

~~~text
Usage: forge show [options] [commit]

Show commit metadata and diff introduced by a commit

Arguments:
  commit              Commit hash, prefix, branch, or tag (default: "HEAD")

Options:
  --algorithm <name>  Diff algorithm to use: myers or lcs (default: "myers")
  --split             Render side-by-side split view (default: false)
  -h, --help          display help for command
~~~

## forge merge

Merge another branch or revision into the current branch

Switch to the receiving branch first. Resolve conflicts, stage each corrected file, then run forge merge --continue.

~~~powershell
forge merge docs
~~~

~~~text
Usage: forge merge [options] [branch]

Merge another branch or revision into the current branch

Arguments:
  branch                   Branch or revision to merge

Options:
  --abort                  Abort an in-progress conflicted merge and restore
                           HEAD (default: false)
  --continue               Complete an in-progress merge after resolving
                           conflicts (default: false)
  --no-ff                  Always create a merge commit even when fast-forward
                           is possible
  --allow-unrelated        Allow merging branches with no common ancestor
                           (default: false)
  -m, --message <message>  Custom merge commit message
  -h, --help               display help for command
~~~

## forge inspect

Inspect and verify any stored object (blob, tree, commit, tag) by hash or prefix

Replace <hash-prefix> with a unique prefix from forge log.

~~~powershell
forge inspect (Read-Host 'Commit hash or prefix')
~~~

~~~text
Usage: forge inspect [options] <hash>

Inspect and verify any stored object (blob, tree, commit, tag) by hash or prefix

Arguments:
  hash        Full SHA-256 hash or unambiguous prefix (min 4 hex chars)

Options:
  --raw       Print only the object content payload (default: false)
  -h, --help  display help for command
~~~

## forge verify

Verify cryptographic integrity and reachability of all objects, refs, and index



~~~powershell
forge verify
~~~

~~~text
Usage: forge verify [options]

Verify cryptographic integrity and reachability of all objects, refs, and index

Options:
  -h, --help  display help for command
~~~

## forge tag

List, create (lightweight or annotated), or delete tags

Omit -a and -m for a lightweight local label. Deleting a tag removes that label.

~~~powershell
forge tag -a v1.0 -m "First release"
~~~

~~~text
Usage: forge tag [options] [name] [target]

List, create (lightweight or annotated), or delete tags

Arguments:
  name                     Tag name to create or delete
  target                   Target commit/branch (default: "HEAD")

Options:
  -a, --annotated          Create an annotated tag object (default: false)
  -m, --message <message>  Tag annotation message
  -d, --delete             Delete a tag (default: false)
  -h, --help               display help for command
~~~

## forge stats

Display measured deduplication, compression, history, and latency metrics



~~~powershell
forge stats
~~~

~~~text
Usage: forge stats [options]

Display measured deduplication, compression, history, and latency metrics

Options:
  -h, --help  display help for command
~~~

## forge login

Authenticate the CLI with a BranchForge hosting server

Use the interactive password prompt. Inline passwords and tokens can remain in shell history.

~~~powershell
forge login --url https://branchforge-api-mehakbera30.onrender.com
~~~

~~~text
Usage: forge login [options]

Authenticate the CLI with a BranchForge hosting server

Options:
  --url <url>                  Server origin URL (default:
                               "http://localhost:4000")
  -u, --username <identifier>  Username or email
  -p, --password <password>    Account password
  --token <pat>                Authenticate directly with a personal access
                               token (bf_pat_...)
  -h, --help                   display help for command
~~~

## forge logout

Remove saved CLI credentials for a BranchForge server



~~~powershell
forge logout --url https://branchforge-api-mehakbera30.onrender.com
~~~

~~~text
Usage: forge logout [options]

Remove saved CLI credentials for a BranchForge server

Options:
  --url <url>  Server origin URL (default: "http://localhost:4000")
  -h, --help   display help for command
~~~

## forge remote

Manage remote repositories configured for this workspace



~~~powershell
forge remote -v
~~~

~~~text
Usage: forge remote [options] [command]

Manage remote repositories configured for this workspace

Options:
  -v, --verbose     Show remote URLs (default: false)
  -h, --help        display help for command

Commands:
  add <name> <url>  Add a new named remote repository
  remove <name>     Remove a configured remote
~~~

## forge remote add

Add a new named remote repository



~~~powershell
forge remote add origin https://branchforge-api-mehakbera30.onrender.com/USER/hello-forge
~~~

~~~text
Usage: forge remote add [options] <name> <url>

Add a new named remote repository

Arguments:
  name        Remote name (e.g. origin)
  url         Remote repository URL

Options:
  -h, --help  display help for command
~~~

## forge remote remove

Remove a configured remote

Removes the local connection only. The hosted repository stays intact.

~~~powershell
forge remote remove origin
~~~

~~~text
Usage: forge remote remove [options] <name>

Remove a configured remote

Arguments:
  name        Remote name

Options:
  -h, --help  display help for command
~~~

## forge push

Push local commits incrementally to a remote repository

Check the destination with forge remote -v. Force pushing can overwrite shared history.

~~~powershell
forge push origin main
~~~

~~~text
Usage: forge push [options] [remote] [branch]

Push local commits incrementally to a remote repository

Arguments:
  remote       Remote name (default: "origin")
  branch       Branch name (defaults to current branch)

Options:
  -f, --force  Allow non-fast-forward updates on unprotected branches (default:
               false)
  -h, --help   display help for command
~~~

## forge fetch

Download remote references and missing objects without modifying working files



~~~powershell
forge fetch origin
~~~

~~~text
Usage: forge fetch [options] [remote]

Download remote references and missing objects without modifying working files

Arguments:
  remote      Remote name (default: "origin")

Options:
  -h, --help  display help for command
~~~

## forge pull

Fetch from remote and merge updates into the current branch

Check the current branch and save edits before integrating remote changes.

~~~powershell
forge pull origin main
~~~

~~~text
Usage: forge pull [options] [remote] [branch]

Fetch from remote and merge updates into the current branch

Arguments:
  remote      Remote name (default: "origin")
  branch      Remote branch name (defaults to current branch)

Options:
  -h, --help  display help for command
~~~

## forge clone

Clone a remote BranchForge repository into a local directory

Run from the parent folder. Choose a fresh destination name.

~~~powershell
forge clone https://branchforge-api-mehakbera30.onrender.com/USER/hello-forge local-copy
~~~

~~~text
Usage: forge clone [options] <url> [directory]

Clone a remote BranchForge repository into a local directory

Arguments:
  url         Remote repository URL
  directory   Destination directory

Options:
  -h, --help  display help for command
~~~

## forge visualize

Inspect recorded ForgeLens operation traces or start the local bridge

Run inside a repository after a commit. Paste the JSON into Visualizer → Load CLI Trace.

~~~powershell
forge visualize --json
~~~

~~~text
Usage: forge visualize [options]

Inspect recorded ForgeLens operation traces or start the local bridge

Options:
  -n, --limit <count>  Maximum recent operation traces to display (default:
                       "10")
  --serve              Start a local read-only HTTP + SSE bridge for ForgeLens
                       UI (default: false)
  --port <port>        Port for the local visualization bridge (default: "4100")
  -h, --help           display help for command
~~~

## forge help

Display help for a command.

Use forge --version to check the installed version. Global --json requests machine-readable output.

~~~powershell
forge help diff
~~~

~~~text
Usage: forge help [command]

Display help for a command.

Usage: forge [options] [command]

BranchForge — Distributed version control system built from scratch

Options:
  -V, --version                             output the version number
  --json                                    Emit machine-readable JSON output (default: false)
  -h, --help                                display help for command

Commands:
  init [options] [directory]                Initialize a new local BranchForge repository (.forge/)
  status [options]                          Show working tree, staging index, and branch status
  add <paths...>                            Stage files and deletions into the index for the next commit
  commit [options]                          Record staged snapshot as a new commit in the repository DAG
  log [options] [revision]                  Show commit history reachable from HEAD or a target revision
  restore [options] <paths...>              Restore working tree files from index, or unstage index changes (--staged)
  branch [options] [name] [target]          List, create, rename, compare, or delete local branches
  checkout [options] <target> [startPoint]  Switch branches, create and switch (-b), or inspect a commit (detached HEAD)
  diff [options] [paths...]                 Show changes between index and working tree, or HEAD and index (--staged)
  show [options] [commit]                   Show commit metadata and diff introduced by a commit
  merge [options] [branch]                  Merge another branch or revision into the current branch
  inspect [options] <hash>                  Inspect and verify any stored object (blob, tree, commit, tag) by hash or prefix
  verify                                    Verify cryptographic integrity and reachability of all objects, refs, and index
  tag [options] [name] [target]             List, create (lightweight or annotated), or delete tags
  stats                                     Display measured deduplication, compression, history, and latency metrics
  login [options]                           Authenticate the CLI with a BranchForge hosting server
  logout [options]                          Remove saved CLI credentials for a BranchForge server
  remote [options]                          Manage remote repositories configured for this workspace
  push [options] [remote] [branch]          Push local commits incrementally to a remote repository
  fetch [remote]                            Download remote references and missing objects without modifying working files
  pull [remote] [branch]                    Fetch from remote and merge updates into the current branch
  clone <url> [directory]                   Clone a remote BranchForge repository into a local directory
  visualize [options]                       Inspect recorded ForgeLens operation traces or start the local bridge
  help [command]                            display help for command
~~~
