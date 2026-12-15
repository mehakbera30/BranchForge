FROM node:22-alpine

WORKDIR /app

# Copy root and all workspace manifests first for deterministic layer caching
COPY package.json package-lock.json* ./
COPY apps/api/package.json ./apps/api/
COPY apps/cli/package.json ./apps/cli/
COPY apps/web/package.json ./apps/web/
COPY packages/core/package.json ./packages/core/
COPY packages/diff-engine/package.json ./packages/diff-engine/
COPY packages/event-recorder/package.json ./packages/event-recorder/
COPY packages/merge-engine/package.json ./packages/merge-engine/
COPY packages/shared/package.json ./packages/shared/
COPY packages/sync-protocol/package.json ./packages/sync-protocol/

RUN npm ci --omit=dev --workspace=@branchforge/api --include-workspace-root

# Copy API and shared workspace package sources
COPY packages ./packages
COPY apps/api ./apps/api

ENV NODE_ENV=production
ENV PORT=4000
ENV FORGE_STORAGE_ROOT=/data/storage

RUN mkdir -p /data/storage

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health/ready').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/src/index.js"]
