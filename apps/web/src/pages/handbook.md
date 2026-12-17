# Start here
Explore the website in a browser, then publish a small project with the Forge CLI. Your first goal is to see a local commit appear in the repository workbench.

## Tour the temporary preview
1. Open Overview and choose Getting-Started. You can browse the public project without signing in.
2. Under Commits, select Handle missing values. The inspector shows the change to src/check.js. Green lines were added and red lines were removed.
3. Select Files to read the project guide. Open Pull Requests and choose Document repository verification to compare docs with main.
4. Return to Repositories to browse public work. Press Ctrl+K to jump to a project or page.

> The preview on port 4173 resets on restart. Registration is closed. Only the preview operator should use the temporary credentials printed by the server. Use the persistent server for your own projects.

## Choose your next step
- **First project** covers setup, account verification and your first push.
- **Review a change** walks through a second branch and a pull request.
- **Command reference** includes examples, arguments and flags. Search for a task like “unstage” or a flag like “--staged”.
- **Architecture** explains how a file becomes a stored object and reaches the web app.

# First project
Use PowerShell on Windows. These steps assume the configured BranchForge checkout is in D:\BranchForge with dependencies installed, Docker running, and the API configured for MongoDB, storage and email delivery.

## 1. Start the persistent site
If the servers are already running, skip this step. Otherwise run the following in the first terminal.

~~~powershell
Set-Location D:\BranchForge
docker compose up -d mongo
npm run dev --workspace=@branchforge/api
~~~

In a second terminal start the web app. Open the Local URL Vite prints. The port can change if another app is using it.

~~~powershell
Set-Location D:\BranchForge
npm run dev --workspace=@branchforge/web
~~~

## 2. Create an account and repository
1. Choose Sign in → Create Account. Enter your username, email and password. If prompted, enter the code sent to your email and select Verify and sign in.
2. Open Repositories → New repository. Enter hello-forge and a description. Choose Private for this exercise.
3. Select Create Repository. An empty history is expected until you push. Open Code to check the clone address.

## 3. Connect the CLI
Open a third PowerShell terminal. This function runs the CLI from your checkout in the current folder. Define it again in each new session. Use the same server origin for login and the remote. The example assumes your API runs on port 4000.

~~~powershell
function Invoke-BranchForge { node "D:\BranchForge\apps\cli\bin\forge.js" @args }
Set-Alias -Name forge -Value Invoke-BranchForge -Scope Global
forge --version
forge login --url http://localhost:4000
~~~

If another tool already uses the name forge, skip Set-Alias and replace forge with Invoke-BranchForge in the examples. Enter credentials at the prompt. Keep passwords, tokens and .env files private.

## 4. Record a snapshot
Use a new folder. If hello-forge already exists, choose another local name. For an existing project, open its folder and skip the folder and README creation commands.

~~~powershell
$new = New-Item -ItemType Directory -Path "$HOME\hello-forge" -ErrorAction Stop
Set-Location $new.FullName
forge init -b main
Set-Content README.md "# Hello Forge" -Encoding utf8
forge add README.md
forge status
forge diff --staged
forge commit -m "Add project guide"
forge log -n 1
~~~

You should see Add project guide and its commit ID. For larger projects, exclude secrets and generated files in .forgeignore before staging anything.

## 5. Publish your commit
Enter your actual BranchForge username when prompted. Run remote add once per project. If you cloned an existing project, check remote -v first.

~~~powershell
$owner = Read-Host "BranchForge username"
forge remote add origin "http://localhost:4000/$owner/hello-forge"
forge remote -v
forge push origin main
~~~

Refresh the repository. Check Commits for Add project guide, then open Files → README.md. If the repository already contains commits, clone it into a fresh directory and bring your changes into that copy.

# Review a change
Continue in hello-forge after the first push. Use a separate branch so main stays unchanged during review.

## 1. Make a branch
~~~powershell
forge checkout -b docs
Add-Content README.md "Run forge status to check your work." -Encoding utf8
forge diff
forge add README.md
forge commit -m "Explain the status command"
forge push origin docs
~~~

## 2. Open a pull request
1. Refresh the repository. Choose Pull Requests → New Pull Request.
2. Set Source branch to docs and the target to Into main. Check the direction before submitting.
3. Enter a title and describe what changed. Select Open.
4. Open the request, expand README.md and inspect the added line. Use the review controls to mark files reviewed or leave feedback.
5. If the change is approved and mergeable, an authorized maintainer can select Merge Pull Request. Verify the result under Files on main.

## 3. Update your local main
~~~powershell
forge checkout main
forge pull origin main
forge log --graph -n 5
~~~

## Resolve a conflict locally
If the PR cannot merge, start with a clean working tree. Update main, switch to docs and merge main into docs. This brings target changes into your source branch.

~~~powershell
forge checkout main
forge pull origin main
forge checkout docs
forge merge main
~~~

If Forge reports a conflict, edit each affected file, remove conflict markers and keep the intended content. For a README conflict, finish with the following commands. Use merge --continue only during an interrupted merge.

~~~powershell
forge add README.md
forge merge --continue
forge push origin docs
~~~

To cancel an in-progress merge, use forge merge --abort before continuing. Reopen the PR and review the updated diff.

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
- The language breakdown counts files by extension. ZIP exports are capped at 64 MiB and 10,000 files.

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
## My project disappeared after a restart
Check which server you opened. The temporary preview starts fresh. Reopen your persistent instance and check the account and API address. Restarting the preview cannot recover its old memory store.

## Login fails
Confirm that your account is verified. Check the API terminal for startup errors and confirm MongoDB is running. Use the same hostname and port for CLI login and origin. Run forge remote -v to check. Keep SMTP and JWT credentials out of screenshots.

## Push rejected
Run forge status, save local edits and confirm your role. On the intended branch, fetch origin and inspect history. Pull the corresponding branch before retrying. For protected branches, push a feature branch and open a PR. Avoid force pushing over another contributor's work.

## No repositories or commits
Search Repositories for accessible projects. Overview shows your own and shared work. Check the selected branch, clear the history filters and verify the push destination. A newly created repository has no files until its first push.

## The CLI cannot find the repository
Run Get-Location in PowerShell. Change to the project folder containing .forge or one of its subdirectories. If forge itself is unavailable, repeat the CLI setup from First project.

# Architecture
A commit is a snapshot of staged paths. The diagram follows a README edit from your laptop to the repository workbench.

## Local storage
1. Working files are the editable files in your folder. Editing README.md alone leaves the previous snapshot unchanged.
2. Running forge add README.md records the staged version. A later edit stays outside the next commit until you stage it again.
3. A blob holds file content. A tree maps names to blobs and subtrees. A commit points to the root tree and parent commits. An annotated tag adds metadata to a named revision.
4. SHA-256 identifies objects. Identical content can reuse the same object. Zlib compresses stored data under .forge/objects. Lockfiles and atomic renames protect writes.

## Branches and merges
A branch names a commit. HEAD tracks your current position. A fast-forward moves the branch tip to a descendant. For diverged histories, a three-way merge compares the two tips with their common ancestor. Overlapping edits may require a decision.

## Remote storage
The CLI exchanges references and missing objects with the API. A push transfers missing data in batches. Fetch downloads objects and references without editing working files. Pull fetches and then integrates changes. The web client reads the hosted repository through the API.

In the persistent setup, MongoDB stores account and repository metadata. The configured storage directory holds repository objects. Back up both together. The temporary preview uses memory and disposable storage.

## See it yourself
~~~powershell
forge status
forge log --graph -n 5
forge show HEAD
forge stats
forge verify
~~~

Copy a hash from the log and run forge inspect followed by that hash. Compare the tree and parent references with the Commit Graph view.
