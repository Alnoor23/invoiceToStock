# syntax=docker/dockerfile:1

# ---- Build stage: install everything, build the web app and bundle the API ----
FROM node:22-alpine AS build
WORKDIR /app

# Copy manifests first so dependency installation is cached until they change.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build

# ---- Runtime stage: production dependencies and build output only ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# The API bundle already contains the shared package, so only third-party runtime dependencies are installed.
RUN npm ci --omit=dev --workspace=@invoice-to-stock/api --include-workspace-root=false && npm cache clean --force

# Keep the same folder layout as the repository: the server finds migrations and the web build relative to itself.
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
COPY apps/api/sample-invoices apps/api/sample-invoices
COPY --from=build /app/apps/web/dist apps/web/dist

# Where the app keeps its own files (the secret that protects saved API keys). Mount a volume here.
ENV DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data

# Run as the unprivileged user that ships with the Node image.
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/server.js"]
