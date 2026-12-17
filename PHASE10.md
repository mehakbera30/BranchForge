# Phase 10 • Live workspaces

This update overlays BranchForge-Phase10-Base.zip. It contains only changed source files, tests, dependency manifests and this guide. Keep a copy of any edits made after exporting the base. No database reset or new credentials are needed.

## Windows installation

Stop the API and web development processes. From D:\BranchForge run the following.

~~~powershell
Expand-Archive -LiteralPath "$HOME\Downloads\BranchForge-Phase10-Update.zip" -DestinationPath . -Force -ErrorAction Stop
npm ci
npm test
npm run build
npm audit
docker compose up -d mongo
npm run dev --workspace=@branchforge/api
~~~

Start npm run dev --workspace=@branchforge/web in a second terminal. Open the URL printed by Vite. Keep the API running on port 4000 for the default Vite proxy. For an alternative clone origin set VITE_CLONE_URL in the web environment. Use an origin without a path.

## Check your installation

1. Sign in. Dashboard shows owned and shared projects. Repositories also shows public projects. A user with no projects should see an empty workspace. The old demo URL redirects to Repositories.
2. Open a project and check the clone address. In Code, the header shows the selected commit. File rows show object hashes and modes. README supports Markdown tables and fenced code. External images are displayed as alt text and relative links as text.
3. Use a disposable repository to test Settings. Add another test account as a contributor. Confirm that the project appears on its dashboard. Remove that collaborator and confirm that private access is gone after refresh.
4. Push a second branch. Open Pull Requests and choose the repository. Pick two different branches. Merge a test change and reopen the PR. Its historical diff compares the first parent with the final merge commit, including conflict resolutions.
5. The visualizer starts empty. Import a real trace or connect the CLI bridge. Reuse is reused objects divided by new plus reused objects.

The update includes a workspace membership test and new assertions for administrator permissions and merged diffs. Browser checks used temporary local data. Validate against your own MongoDB and FlowStudio separately. Profile editing, contribution history and per-file last-change history are outside this update.
