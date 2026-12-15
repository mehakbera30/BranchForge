# BranchForge email verification

## Windows with your existing MongoDB container

Use the Phase 8 project folder for the changes-only ZIP, or extract the full project separately. Stop the old API and Vite processes first. Leave branchforge-mongo running. Keep a backup of both the MongoDB volume and the original object store. This setup does not migrate either one.

Before enabling verification, confirm you can receive mail at the address registered to your existing account. If you used an example address, keep the old API available until you have a migration plan. The new API requires verification for existing users too. Account email changes and recovery are outside this update.

Run in the folder containing package.json with Node 24. The following PowerShell commands assume your existing object store is under Downloads.

```powershell
$storage = "$HOME\Downloads\BranchForge-Updated\BranchForge\.branchforge-storage"
if (!(Test-Path "$storage\repos")) { throw "Locate your original repository storage first" }
npm ci
npm run setup:local -- "$storage"
notepad .env
```

The setup script creates a root .env once. It leaves any existing file untouched. In that case, merge missing settings from .env.example, keep your own strong secrets and use an absolute FORGE_STORAGE_ROOT. Old PowerShell environment variables take precedence over .env. Start a new terminal if an earlier session set overrides.

Set SMTP_USER and SMTP_FROM to your authorized sender email and SMTP_PASS to your SMTP credential. Quote values containing spaces or # with single quotes. The generated settings use Gmail on port 465 with TLS. For Gmail use an app password if your account supports one. For another provider set its SMTP_HOST, port and credentials. Port 587 commonly uses SMTP_SECURE=false with required STARTTLS. Never share the .env file or commit it. In local development EMAIL_VERIFICATION=true enables the flow. Production always requires verification.

```powershell
npm run check:email
npm run dev --workspace=@branchforge/api
```

In a second terminal at the same project root run the following.

```powershell
Invoke-RestMethod http://127.0.0.1:4000/api/health
Invoke-RestMethod http://127.0.0.1:4000/api/health/ready | ConvertTo-Json -Depth 5
npm run dev --workspace=@branchforge/web
```

Check for storeKind mongoose and the original storageRoot in the startup log. Open http://localhost:5173/auth. Sign out first if a previous session is still displayed. Register with a working inbox or sign in using an existing account. Enter the eight-digit email code. Codes expire after 10 minutes and allow five attempts. Resending after 60 seconds replaces the previous code. After an SMTP failure, fix the configuration, restart the API, wait 60 seconds and use Sign In with the original credentials. The account is already pending.

Verify that the dashboard opens and that a previously stored file can be viewed. Sign in again to confirm that verification persists. CLI users must verify in the web UI before signing in. New access secrets invalidate old access JWTs. Refresh tokens are rotating random strings stored as hashes. The refresh secret also protects the stored email code digest. Changing the secret invalidates outstanding codes.

## Docker production

Run npm run setup:production once. Edit .env.production locally. Fill in the SMTP values and CORS_ORIGIN with your real HTTPS frontend origin. The generated MongoDB host mongo and /data/storage refer to Docker services and volumes. Production creates separate volumes and will not automatically see the Windows repositories. Do not point it at an existing metadata database without its matching object storage. The included MongoDB service uses an internal network and does not configure database credentials. Configure authentication and backups for an actual deployment.

```powershell
npm run check:email -- .env.production
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

The production web port binds to 127.0.0.1:8080 to avoid the existing DevIncident binding on port 80. Supply an HTTPS reverse proxy before public use. Do not run the development Compose web service on the same port at the same time.

## Verification scope

Run npm test, npm run build and npm run test:e2e from the project root. Browser tests capture verification messages in memory. The SMTP check verifies authentication only. Actual inbox delivery and live MongoDB persistence require your local configuration.
