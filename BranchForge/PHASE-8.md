# BranchForge Phase 8

This release uses BranchForge-Updated.zip plus the registration fix. The changes-only archive contains the same modified files as the full release. Use one archive.

## Updating a local project on Windows

1. Back up your project and stop its API and web processes. Keep your MongoDB data, .env, .branchforge-storage, .forge directories and CLI credentials. The archives contain source only.
2. If your source matches BranchForge-Updated, extract the changes-only ZIP beside the existing BranchForge folder and allow file replacement. If you have edited any of the listed files, extract separately and compare changes before copying. For a clean install, extract the full archive to a new folder.
3. In the BranchForge root run the following checks with Node 24.

```powershell
npm ci
npm test
npm run build
npm run test:e2e
```

Playwright looks for installed Edge or Chrome on Windows. If neither is available, run `npx playwright install chromium`. Restart the API and web app using your existing configuration. If you previously linked the CLI from another directory, run `npm link` inside apps/cli in the new directory before using the global forge command.

## What to check

- Run forge login without --password. The terminal hides all password characters. Passing a password as an argument can still expose it in shell history.
- Commit identity follows --author, FORGE_AUTHOR_NAME with optional FORGE_AUTHOR_EMAIL, .forge/config user, saved login for the origin remote, then OS username. Set an explicit identity to avoid publishing a local username. Existing commits keep their authors.
- Push checks ancestry before object transfer and detects a changed tip at negotiation. Fetch and integrate remote work before retrying. The server still checks the final reference update. Batches split by encoded bytes. A single object larger than the 2 MiB JSON request limit still needs to be reduced or stored separately.
- Pull requests show the default target and merge direction. Merged diffs use the merge commit's two parents, so both parent histories must still be available. File review counts track the current diff. Sign in for the live global inbox.
- Owners and administrators can manage members and visibility in Settings. Check access from a second account when switching visibility. Making a repository public exposes its history.
- ForgeLens divides reused objects by reused plus new objects. Long graph edges route around intermediate nodes. The dashboard stacks repository details on narrow screens.

## Test scope

The Mongoose tests use real ObjectIds and schema documents with mocked database operations. The API and browser workflows use the in-memory metadata store. To verify your MongoDB deployment separately, run the server with your normal MongoDB settings, push a new branch to a disposable repository, clone it into a fresh folder, and compare the branch hashes.
