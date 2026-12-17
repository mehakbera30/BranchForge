# BranchForge 11

This update overlays the Phase 10 project with the temporary preview installed. It contains only changed source files, dependency manifests, tests and this guide. Keep a backup of local edits before replacing matching files. Stop the API, frontend and preview before npm ci. Do not share generated passwords.

## Quick preview

Extract into the existing project root, then run npm ci and node preview.cjs. Wait for Ready. The preview generates a fresh owner password and example repository on each run. Public registration stays closed. Keep the existing tunnel running if it still targets port 4173. A restarted Quick Tunnel receives a different URL.

## Persistent local development

Run docker compose up -d mongo followed by npm run dev --workspace=@branchforge/api. In a separate terminal run npm run dev --workspace=@branchforge/web. Existing .env and repository data stay in place. No new credentials are required. Use two verified accounts to test follows and notifications. Only public projects owned by the profile account contribute to its public feed. Personal activity includes private projects in your workspace. Pins use your existing bookmarks.

## Checks

Run npm test for 85 functional tests followed by the standalone benchmark. npm run test:all retains a combined run. The benchmark still uses 100 and 1,000 files with two runs and the 180 second limit. Its setup and reporting use bounded batches. Actual Windows timings depend on local storage and load. Run npm run build and npm audit before sharing.

## Scope

- Heatmaps use UTC dates and the latest 5,000 logged events. Actions include repository updates, pushes and pull requests. Recent commits inspect up to 20 branch tips per project and up to five first-parent commits per tip.
- File rows trace up to 250 first-parent commits. Languages are grouped by file extension and counted by file. ZIP exports contain the selected snapshot only, limited to 64 MiB and 10,000 files.
- README links support repository paths and web URLs. Local raster images are limited to 5 MiB. External HTTPS images load from their original hosts. Avatar uploads use a square crop.
- Ctrl+K searches accessible repositories and navigation actions. The Bell displays up to 50 recent notifications. Click the avatar for profile, settings and logout.
- This update does not publish the CLI or provision cloud hosting.
