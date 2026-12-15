# BranchForge Deployment & Operations Guide

## 1. Local Development (Windows PowerShell)

```powershell
# 1. Install all workspace dependencies
npm ci

# 2. Copy local development environment template
Copy-Item .env.example .env

# 3. Start MongoDB locally (or via Docker Compose mongo service)
docker compose up -d mongo

# 4. Run API (port 4000) and Web UI (port 5173)
npm run dev --workspace=@branchforge/api
npm run dev --workspace=@branchforge/web
```

## 2. Local Docker Compose Stack

`docker-compose.yml` builds multi-stage production images for both `api` and `web` (Nginx), wires MongoDB on `127.0.0.1:27017` with persistent named volumes (`branchforge_mongo_data` and `branchforge_storage_data`), and waits on health checks:

```powershell
docker compose build --no-cache
docker compose up -d
docker compose ps
```

- Web UI & Nginx reverse proxy: `http://localhost:8080`
- Frontend health check: `http://localhost:8080/healthz`
- API readiness probe: `http://localhost:4000/api/health/ready`

## 3. Production Deployment (`docker-compose.prod.yml`)

`docker-compose.prod.yml` enforces strict security defaults:
- MongoDB is **not** exposed on any host port (reachable only on the internal Docker bridge network).
- API startup runs `validateApiConfig()` and **refuses to start** if `JWT_ACCESS_SECRET` or `JWT_REFRESH_SECRET` is missing, shorter than 32 characters, identical, or uses a placeholder value, or if `CORS_ORIGIN` is missing or `*`.
- `COOKIE_SECURE=true`, `COOKIE_SAMESITE=strict`, and `app.set('trust proxy', 1)` are enabled.

```bash
cp .env.production.example .env.production
# Fill in strong 64+ hex secrets for JWT_ACCESS_SECRET and JWT_REFRESH_SECRET
# Set CORS_ORIGIN=https://your-domain.example.com

docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

## 4. HTTPS / TLS Termination (Reverse Proxy)

Place Nginx or Caddy in front of the `web` service (`port 80`) to terminate TLS with Let's Encrypt / ACME certificates and forward `X-Forwarded-Proto: https` and `X-Forwarded-For`:

```nginx
server {
  listen 443 ssl http2;
  server_name branchforge.example.com;

  ssl_certificate     /etc/letsencrypt/live/branchforge.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/branchforge.example.com/privkey.pem;

  client_max_body_size 50m;

  location / {
    proxy_pass http://127.0.0.1:80;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_buffering off;
  }
}
```

## 5. Health Probes & Structured Logging

- **Liveness:** `GET /api/health/live` -> `200 { ok: true, status: "live" }`
- **Readiness:** `GET /api/health/ready` -> `200` when MongoDB `readyState === 1` and `FORGE_STORAGE_ROOT` is writable (`503` otherwise)
- **Logs:** Structured JSON lines emitted with `requestId` (`X-Request-Id`), `method`, `path`, `statusCode`, `durationMs`, and `userId`.

## 6. Backup & Restoration Verification

```powershell
# Create a checksum-verified backup of CAS storage (and optionally MongoDB)
node scripts/backup.mjs --storage=./.branchforge-storage --out=./backups/snap-01
# With MongoDB export:
node scripts/backup.mjs --storage=/data/storage --mongo=mongodb://127.0.0.1:27017/branchforge --out=./backups/snap-01

# Verify every file's SHA-256 checksum and validate ObjectStore CAS integrity
node scripts/restore-verify.mjs --backup=./backups/snap-01
```
