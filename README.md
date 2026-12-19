# BranchForge

**Live website → [https://branchforge-lime.vercel.app/](https://branchforge-lime.vercel.app/)**

[Explore the public test repository](https://branchforge-lime.vercel.app/repo/mehak2005/branchforge-production-test) · [Website and CLI guide](docs/BranchForge-Guide.md) · [Architecture](https://branchforge-lime.vercel.app/architecture) · [API readiness](https://branchforge-api-mehakbera30.onrender.com/api/ready)

BranchForge is a distributed version control system built in JavaScript. Use the Forge CLI to save snapshots and branch offline. Push changes to a shared repository, review the diff in your browser and resolve conflicts before merging.

![BranchForge repository workbench with the file explorer, commit history and a selected diff](docs/images/workbench.png)

*Sample workspace · Select a commit to see the files and lines it changed.*

## Repository walkthrough

These captures follow the deployed test repository. The first change adds a footer to a page. A second exercise edits the same README line on two branches.

<details>
<summary>Start a repository and compare branches</summary>

**Create a repository**

![The empty repository opens on main before the first push](docs/images/branchforge/empty.png)

**Trace the feature branch**

![The graph connects the initial snapshot, the README edit and the footer commit](docs/images/branchforge/graph.png)

**Choose the source and target**

![The new pull request form compares conflict-b with conflict-a](docs/images/branchforge/create.png)

</details>

### Review a change

PR #1 adds a blank line and a footer to `index.html`. The reviewer can switch between unified and split views before merging into `main`.

![PR 1 with two added lines in index.html and the merge control](docs/images/branchforge/review.png)

![Merge commit 0428b0c on main and the feature-footer branch in the commit history](docs/images/branchforge/merge.png)

### Resolve a conflict

PR #3 compares `conflict-b` with `conflict-a`. The resolver shows the target on the left, the incoming change in the middle and the editable result on the right.

![The README conflict prevents the merge until the markers are resolved](docs/images/branchforge/conflict.png)

**After choosing Accept Both** · The preview retains both headings. The reviewer can edit the combined text before selecting **Complete Merge**.

![Conflict count at zero with both README headings preserved and Complete Merge enabled](docs/images/branchforge/resolved.png)

## More screenshots

<details>
<summary>Documentation and architecture</summary>

**First project**

![The in-app guide walks through creating a first project](docs/images/branchforge/docs.png)

**How a snapshot reaches the server**

![Architecture view from working files to the hosted workspace](docs/images/architecture.png)

</details>

<details>
<summary>Design history · earlier layouts and interface concepts</summary>

These earlier screens document the design process. The deployed interface has changed.

**Account overview**

![Dark account overview with contribution history](docs/images/branchforge/dashboard.png)

**Light theme**

![Earlier profile and activity view](docs/images/branchforge/indigo.png)

**Mobile layout**

![Narrow profile view with stacked activity panels](docs/images/branchforge/mobile.png)

**Repository overview**

![Earlier file list and README preview](docs/images/branchforge/repository.png)

**History workbench concept**

![Commit history and a CSV import diff in a three-pane layout](docs/images/branchforge/history-concept.png)

**Dark academia concept**

![Brown repository workspace with a file list and branch history](docs/images/branchforge/academia.png)

**Light repository concept**

![Light project browser with recent commits](docs/images/branchforge/light-repo.png)

**Activity feed concept**

![Repository shortcuts, recent activity and review requests](docs/images/branchforge/activity.png)

**Projects concept**

![Repository list with a pull request summary](docs/images/branchforge/projects.png)

</details>

## What happens when you push?

A one-line README edit in the deployment test transferred three objects. The CLI wrote a new file blob, a tree referencing that blob and the unchanged files, and a commit referencing the tree and its parent. The server already had the rest of the history.

1. **Stage and commit.** Forge stores file snapshots under `.forge/`. SHA-256 identifiers let identical content share storage. Trees describe directory entries, and commits connect snapshots through parent links.
2. **Negotiate.** The CLI reads remote branch tips and asks the API which reachable objects are missing. It sends small objects in batches and splits large transfers into resumable chunks.
3. **Verify and publish.** The API checks that the proposed commit and its dependencies can be read and verified. A compare-and-swap updates the branch only if its previous tip still matches the expected value.
4. **Review.** The web workspace compares branches and previews a three-way merge. Reviewers can inspect individual lines and edit conflicting regions before completing the merge.

## Try the CLI locally

Use Node.js 24 and npm. Git downloads the application source. The Forge CLI creates and manages the separate sample repository. These PowerShell commands assume a new checkout and a fresh terminal.

~~~powershell
git clone https://github.com/mehakbera30/BranchForge.git
Set-Location BranchForge
npm ci
$forge = (Resolve-Path .\apps\cli\bin\forge.js).Path
node $forge --help

$demo = Join-Path ([System.IO.Path]::GetTempPath()) ("forge-demo-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $demo -ErrorAction Stop
Push-Location $demo
node $forge init -b main
Set-Content README.md "# First snapshot"
node $forge add README.md
node $forge commit -m "Create first snapshot" --author "Demo User <demo@example.org>"
node $forge log
node $forge verify
~~~

The first commit should contain one blob, one tree and one commit. Use `node $forge status` to check the working tree. Keep this terminal open for the hosted walkthrough.

### Publish the sample

Create an empty **private** repository named `hello-forge` in [BranchForge](https://branchforge-lime.vercel.app/). In the sample directory, run the following commands. Enter your password at the prompt.

~~~powershell
$server = 'https://branchforge-api-mehakbera30.onrender.com'
$owner = Read-Host 'BranchForge username'
node $forge login --url $server --username $owner
node $forge remote add origin "$server/$owner/hello-forge"
node $forge push origin main
node $forge checkout -b add-usage
Add-Content README.md 'Use forge status to check your working tree.'
node $forge diff
node $forge add README.md
node $forge commit -m "Document the status command"
node $forge push origin add-usage
Pop-Location
~~~

Open **Pull Requests → New Pull Request**, select `add-usage` as the source and `main` as the target, and enter a title. Review the README diff before merging. The [full guide](docs/BranchForge-Guide.md) covers cloning, team access, conflict resolution and the CLI reference.

## Inside the system

| Component | Responsibility |
| --- | --- |
| [CLI](apps/cli) | Commander.js commands, authentication and transfer progress |
| [Core](packages/core) | Object serialization, compression, staging, atomic writes, commits, tags and branch references |
| [Diff](packages/diff-engine) and [merge](packages/merge-engine) | Myers and LCS diffs, common ancestry and three-way merges |
| [Sync protocol](packages/sync-protocol) | Reachability, transfer encoding, integrity and fast-forward checks |
| [API](apps/api) | Express routes, repository permissions, collaboration and MongoDB storage |
| [Web](apps/web) and [event recorder](packages/event-recorder) | React and Vite workspace, graph exploration and ForgeLens operation replay |
| [Shared](packages/shared) | Error types, constants and exit codes |

### Deployment and persistence

The hosted frontend runs on Vercel. The API runs on Render with MongoDB for metadata and completed repository objects. Incomplete upload chunks use temporary storage. A production redeploy check found unchanged branch hashes, then a fresh clone verified all 22 objects across seven commits. This was a small test repository.

## Push performance

The original verification path repeatedly fetched individual objects from MongoDB. The optimized path prefetches small compressed objects for repositories with at most 256 objects and 2 MiB of recorded storage. Individual reads handle misses. Each object still goes through the normal integrity checks.

| Observed request time | Before | After |
| --- | ---: | ---: |
| Read references | 2.70 s | 2.72 s |
| Negotiate transfer | 2.43 s | 2.58 s |
| Upload batch | 4.78 s | 4.17 s |
| Finalize push | 10.34 s | 3.62 s |
| **End to end** | **20.43 s** | **13.23 s** |

The two hosted pushes transferred three objects each. The first created a branch and the second updated it. Total elapsed time fell by about 35% in these runs. The updated server reported 243 ms inside verification. Network and hosting conditions varied, and these observations do not establish a typical latency or isolate the effect of the change.

## Run checks

From the application root after `npm ci`:

~~~powershell
node --experimental-test-module-mocks --test BranchForge-check.mjs BranchForge-push-check.mjs
npm run build --workspace=@branchforge/web
~~~

The focused tests cover duplicate requests, author selection, batched lookups, read fallbacks and detection of missing or corrupted objects. They use simulated database operations. The [test directory](tests) contains the broader unit and integration suites.

## Engineering notes

| Area | Documentation |
| --- | --- |
| Local history | [Architecture](docs/phase-01-architecture.md) · [Object storage](docs/phase-02-object-storage.md) · [Staging and commits](docs/phase-03-staging-commits.md) · [Branching](docs/phase-04-branching-checkout.md) · [Diff and merge](docs/phase-05-diff-merge.md) |
| Hosting | [Access control](docs/phase-06-backend-auth.md) · [Synchronization](docs/phase-07-remote-sync.md) · [Web interface](docs/phase-08-web-interface.md) |
| Collaboration | [Commit graph](docs/phase-09-commit-graph.md) · [ForgeLens](docs/phase-10-forgelens.md) · [Pull requests](docs/phase-11-collaboration.md) · [Analytics and tags](docs/phase-12-analytics-time-machine.md) |
| Operations | [Reliability and benchmarks](docs/phase-13-reliability-benchmarks.md) · [Deployment and CI](docs/phase-14-deployment-interview-guide.md) · [Checklist](docs/checklist.md) |
