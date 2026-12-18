# BranchForge • Vercel + Render
Start with a clean checkout of the Workbench and Docs version. These changes do not migrate existing accounts or local repositories. Use a fresh database. Push local projects to it after deployment. No hosting secrets belong in Git, chat or Vercel.

## 1. Data and email
- Create a free cluster at https://cloud.mongodb.com/ or use a dedicated fresh database on an existing cluster. Create a database user with readWrite for branchforge only. Put /branchforge before the question mark in the Node driver connection string. URL-encode special characters in the password. Allow the Render service's outbound IP ranges in Atlas Network Access (Render dashboard → service → Connect → Outbound). If the first deploy waits for MongoDB, allow those ranges and retry.
- In https://app.brevo.com/ verify your sender. Get the SMTP login and an SMTP key. SMTP_FROM is the verified sender email. SMTP_USER is the SMTP login. SMTP_PASS is the SMTP key, not your account password. The blueprint selects port 2525 with STARTTLS required.
- Keep within free quotas. The blueprint sets a 50 MiB per-repository limit. Monitor total database usage and mail limits. Temporary upload chunks can require retransmission after a restart.

## 2. API
On https://dashboard.render.com/ choose New → Blueprint, connect mehakbera30/BranchForge, main, render.yaml at the root. Check Free plan. Fill MONGODB_URI, SMTP_USER, SMTP_PASS, SMTP_FROM only in Render. The blueprint generates both JWT secrets. Wait for a successful deploy. Open the actual Render URL followed by /api/ready and check ok=true and objectStore=mongo.

## 3. Web
Before importing to Vercel, check that vercel.json points to your actual Render hostname. If Render added a suffix, update the destination keeping /api/:path* then commit and push vercel.json. Never send authentication traffic to an unverified URL.
At https://vercel.com/new import the same GitHub repository from main. Keep root as the repository root, framework Other, Node 24.x. Use the install, build and output settings in vercel.json. Leave VITE_API_URL and VITE_BF_PREVIEW unset. Set VITE_CLONE_URL to the exact HTTPS Render origin without /api or a trailing slash. Deploy. The browser uses /api through Vercel and the CLI connects directly to Render.
Update CORS_ORIGIN on Render to the actual Vercel origin without a trailing slash. Save and wait for the restart. Do not enable wildcard CORS.

## 4. Verify
- Visit /api/ready on the Vercel domain. Expect JSON with objectStore=mongo. Reload /architecture and /cli-setup and check navigation.
- Register with an email you control, verify, sign in, refresh and create a private test repository. Use forge login --url followed by the Render origin. Push a small test file and record its commit hash.
- Restart Render. Clone into a fresh folder and compare the commit hash. Run forge verify. Confirm a signed-out browser cannot view that private project. Check sign-out and refresh before sharing.
- If email delivery fails check Brevo logs, the verified sender and SMTP key. If an API call returns HTML, verify the rewrite and project root. Do not use node preview.cjs on either host.
