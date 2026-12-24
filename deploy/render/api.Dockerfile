# GO API image for Render (Docker runtime). Node runs the TypeScript sources directly (no build step). The only runtime
# package is the PostgreSQL driver (pg), installed from apps/api/package-lock.json with npm ci. No PostgreSQL client
# binary is installed: the API, the expiry worker and the migration runner connect through the driver.
# The container applies pending migrations, then starts the API. Build context is the repository root.
FROM node:22.23.4-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Production dependencies first, so this layer is reused until the lockfile changes.
COPY apps/api/package.json apps/api/package-lock.json apps/api/
RUN cd apps/api && npm ci --omit=dev --no-audit --no-fund

COPY . .
USER node
EXPOSE 3002

# Migrations first (idempotent: already-applied files are skipped), then the API. `exec` makes the API the process that
# receives SIGTERM from Render.
CMD ["sh", "-c", "node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/migrate.mjs && exec node --experimental-strip-types --disable-warning=ExperimentalWarning apps/api/src/main.ts"]
