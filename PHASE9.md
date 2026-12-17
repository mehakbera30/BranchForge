# BranchForge Phase 9

## Local setup on Windows

Extract to a fresh directory. Keep your original .env and .branchforge-storage backed up. Use the same MongoDB database and matching storage folder for existing repositories. Relative storage paths resolve from the API process working directory. Use an absolute FORGE_STORAGE_ROOT to point to your existing objects if moving folders.

Run from the directory containing package-lock.json in PowerShell.

~~~powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
node -e "for (let i=0;i<2;i++) console.log(require('node:crypto').randomBytes(48).toString('hex'))"
~~~

For a new installation, put one generated value in JWT_ACCESS_SECRET and the other in JWT_REFRESH_SECRET in the root .env. Keep existing strong keys when upgrading. Changing keys can invalidate sessions or pending codes. Shell environment variables take precedence. Production rejects the sample keys and Compose fallbacks.

Set EMAIL_VERIFICATION=true to enable verification for new registrations. Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS and SMTP_FROM in .env. For Gmail use smtp.gmail.com, 465, true, your address, an app password and the same sender address. For STARTTLS use 587 and false. Keep credentials private. Restart the API after edits.

~~~powershell
docker compose up -d mongo
npm run dev --workspace=@branchforge/api
~~~

In another terminal from the same directory run the following.

~~~powershell
npm run dev --workspace=@branchforge/web
~~~

Open http://localhost:5173 and create a new account with an inbox you control. Confirm that a wrong code fails and the latest correct code opens the dashboard. After reloading, sign in with the same credentials to return to verification. Resend requires a 60-second wait. Codes expire after 10 minutes or five incorrect guesses. A delivery failure leaves the account pending. Fix SMTP, restart, sign in and request another code. Pending registrations reserve the username and email until verified or administratively removed. Disabling verification does not unlock pending accounts. Existing active accounts keep working.

For CLI login run node apps/cli/bin/forge.js login -u YOUR_USERNAME and enter the password at the masked prompt. Avoid passing passwords as command arguments.

## Checks

Run npm test and npm run build. Email tests use an injected mail sender and an in-memory store. For a live smoke test, restart the API between registration and code entry to confirm MongoDB persistence. Run CLI login before and after verification. Only the second attempt should succeed.
