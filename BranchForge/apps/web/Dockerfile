FROM node:22-alpine AS builder

WORKDIR /app

# Copy root and all workspace manifests so npm ci resolves workspace links deterministically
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

RUN npm ci --workspace=@branchforge/web --include-workspace-root

# Copy frontend and required internal workspace package sources
COPY packages/shared ./packages/shared
COPY packages/diff-engine ./packages/diff-engine
COPY apps/web ./apps/web

RUN npm run build --workspace=@branchforge/web

FROM nginx:1.27-alpine

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/healthz > /dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]
