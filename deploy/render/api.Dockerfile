# GO API image for Render (Docker runtime). The API reaches PostgreSQL through the psql client, so the client is installed
# here. Node runs the TypeScript sources directly (no build step). The container applies pending migrations, then starts.
# Build context is the repository root (see deploy/render/api.yaml and docs/33-deployment.md).
FROM node:22.23.4-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app
COPY . .
USER node
EXPOSE 3002

# Migrations first (idempotent: already-applied files are skipped), then the API. `exec` makes the API the process that
# receives SIGTERM from Render.
CMD ["sh", "-c", "node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/migrate.mjs && exec node --experimental-strip-types --disable-warning=ExperimentalWarning apps/api/src/main.ts"]
