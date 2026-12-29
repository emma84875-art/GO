# 33. Deployment: GO API, Supabase and the web app

Status: deployment files written and verified locally. Not deployed. The sandbox cannot reach Render (its network proxy refuses api.render.com and the live site), and the Docker daemon is not running here, so the API image has not been built. Nothing below claims a live result.

No secret value appears in this repository or in this document. Each secret is entered by the owner in the Render dashboard or the Supabase dashboard.

## 1. Services

| Service | Platform and plan | Source | Purpose |
| --- | --- | --- | --- |
| `go-api-staging` | Render web service, Docker runtime, free plan | `deploy/render/api.yaml`, image `deploy/render/api.Dockerfile` | The GO API: airport search, flights, hotels, cars, trips. |
| Web site (static) | Render static site, free plan | `npm run build:web`, publish `apps/web/dist` | The customer web app. |
| `go-search-staging` | Render web service, free plan | `deploy/render/search-service.yaml` (unchanged) | Flight search through the supplier. Not connected until a supplier is approved. |
| Supabase project | Supabase, PostgreSQL and Auth | Migrations from `supabase/migrations` | Database and sign-in. |

### 1.1 `go-api-staging` (create in the Render dashboard from `deploy/render/api.yaml`)

- Runtime: Docker. Dockerfile: `deploy/render/api.Dockerfile`. Docker build context: repository root.
- Health check path: `/health`. Auto-deploy: off, so the owner approves each deploy.
- Start: the image's command runs `scripts/migrate.mjs` (applies pending migrations, idempotent), then `apps/api/src/main.ts`. Render's free plan has no pre-deploy command, so migrations run at start.
- The API and the migration runner use the `pg` driver (pinned exactly in `apps/api/package-lock.json`) through a bounded connection pool. The image contains no PostgreSQL client binary. Every database connection is TLS-verified against the Supabase CA certificate (`PGSSLMODE=verify-full`).
- Port: Render sets `PORT`. The API reads it.

### 1.2 Web site (static)

- Build command: `npm run build:web`
- Publish directory: `apps/web/dist`
- Environment variables:
  - `GO_API_BASE_URL`: the API's HTTPS origin, for example `https://<api-service-name>.onrender.com`. No path, no trailing slash. Required for the airport search to work. The build refuses `http://` in production.
  - `GO_FLIGHT_SEARCH_ENDPOINT`: the search service's search route, for example `https://<search-service>.onrender.com/api/flights/search`. Leave unset until the search service is running. Flight search shows "not connected" without it.
  - Do not set `GO_WEB_BUILD`. It defaults to `production`. A development build turns on the development journey, which production refuses.
- The API must list this site's origin in `API_ALLOWED_ORIGINS` (see section 3).

### 1.3 Free plan limits

Free services sleep after about 15 minutes without traffic. The first request after a sleep is slow. The first airport search after a sleep may time out in the browser; retry it. No paid upgrade is part of this plan.

## 2. Supabase

Requirements:

1. Auth enabled. The API verifies Supabase Auth tokens with HS256. Confirm the project still signs tokens with the legacy JWT secret. If the project has moved to asymmetric signing keys, HS256 verification fails and the API needs changing first.
2. Database connection: use the session pooler (IPv4), not the direct connection, because Render's free plan has no IPv6 route. Port `5432`. Username `postgres.<project-ref>`. TLS with certificate and host name verification (`PGSSLMODE=verify-full`) using the Supabase CA certificate. Before the first deploy, the owner downloads the CA certificate from the Supabase dashboard (Project Settings, Database, SSL Configuration) and supplies its PEM text as `GO_PG_CA_CERT`. The API refuses to start without a CA. Certificate verification must not be disabled. The session pooler's requirements on this host and port are not verified from this repository and must be confirmed against the Supabase connect page before the first live connection.
3. Schema state before the first API start:
   - On an empty project, the API's start command applies all 20 migrations in order.
   - `go-dev-free` already holds six of these migrations' objects, and its Supabase history has six rows. Run the read-only check first: `node --experimental-strip-types scripts/migrate.mjs --check`. It prints the ledger state, the recorded migrations and the pending ones, and changes nothing.
   - Record the six verified migrations explicitly, and only those: `node --experimental-strip-types scripts/migrate.mjs --baseline=20261112000000_initial_schema.sql,20261119000000_phase14_security.sql,20261119120000_function_hardening.sql,20261122000000_auth_roles_and_mfa.sql,20261122130000_trigger_privileges.sql,20261122150000_super_admin_mfa_reset.sql` (one argument, comma-separated, no spaces). The runner checks each name against the evidence in the database and records it in one transaction. It refuses any other name, a duplicate, or a name whose objects are missing. Do not run `--baseline` with no names, and do not baseline a schema you have not checked. The runner refuses an edited applied migration.
   - Then run the normal apply, which adds the remaining 14 migrations. Each migration runs in one transaction with its ledger record, so a failure leaves neither a partial schema nor a record.
4. Airport catalogue: the attached OurAirports file is not in the repository (12.8 MB). Import it once, from a workstation that has the file, after the migrations have run:

   ```
   PGHOST=<session-pooler-host> PGPORT=5432 PGUSER=postgres.<project-ref> PGDATABASE=postgres PGSSLMODE=verify-full PGSSLROOTCERT=<path-to-supabase-ca.crt> \
   node --experimental-strip-types scripts/import-airports.mjs --csv <path-to-airports.csv>
   ```

   The importer uses the same pooled driver as the API (`apps/api/src/pg-runtime.ts`) and needs no PostgreSQL client. It uses the same `PG*` variables and verified TLS settings as the API. Supply `PGPASSWORD` from the dashboard in your shell. Do not type it into a shared log. The importer checks the file's SHA-256 against the pinned value (`feee91e9…b6b5c1`). A repeat run reports `already-published` and changes nothing.

Row counts from the attached file (verified locally, the same importer): 86,476 records. Commercial (customer search) 4,009. IATA code but excluded type (heliport, seaplane base, balloonport, closed) 254. IATA code but no scheduled service 4,791. No IATA code 77,422.

## 3. Environment variables

Names, whether required, and where the value comes from. Values are never written here.

### 3.1 `go-api-staging`

| Variable | Set in | Value source |
| --- | --- | --- |
| `GO_ENVIRONMENT` | blueprint | `production` |
| `API_ALLOWED_ORIGINS` | dashboard (secret: no) | The web site's exact origin, for example `https://go-yeqi.onrender.com`. |
| `API_JWT_ISSUER` | dashboard | `https://<project-ref>.supabase.co/auth/v1` |
| `API_JWT_SECRET` | dashboard, secret | Supabase dashboard, Project Settings, API, JWT secret. At least 32 characters. |
| `GO_FIELD_KEY` | dashboard, secret | 32 random bytes, base64. Generate once with a local tool and store it in a password manager. Losing it makes sealed passenger data unreadable. |
| `GO_FIELD_KEY_ID` | blueprint | `k1` |
| `FLIGHT_SUPPLIER`, `HOTEL_CATALOGUE`, `CAR_RENTAL_CATALOGUE` | blueprint | `none`. The API refuses `fixture` in production. |
| `API_RATE_LIMIT` | blueprint | `120` requests per minute per address. |
| `PGHOST` | dashboard, secret | Supabase session pooler host. |
| `PGPORT` | blueprint | `5432` |
| `PGDATABASE` | blueprint | `postgres` |
| `PGUSER` | dashboard, secret | `postgres.<project-ref>` |
| `PGPASSWORD` | dashboard, secret | Supabase database password. |
| `PGSSLMODE` | blueprint | `verify-full`. Any other value is refused. |
| `GO_PG_CA_CERT` | dashboard, secret: no | Supabase CA certificate as PEM text, from Project Settings, Database, SSL Configuration. The owner supplies it. Exactly one of this and `PGSSLROOTCERT` is required. |
| `GO_PG_POOL_MAX` | blueprint | `5` (1 to 20). |
| `GO_PG_CONNECT_TIMEOUT_MS`, `GO_PG_STATEMENT_TIMEOUT_MS` | optional | Defaults 5000 and 15000. |

Optional, left unset: `API_HTTPS` (defaults to on), `API_MAX_BODY_BYTES`, `API_RATE_WINDOW_SECONDS`. `GO_DEV_JOURNEY`, `API_ALLOW_LOCAL_ORIGINS` and any `fixture` value are refused in production.

### 3.2 Web site

| Variable | Value source |
| --- | --- |
| `GO_API_BASE_URL` | The API service's HTTPS address. |
| `GO_FLIGHT_SEARCH_ENDPOINT` | Optional, see section 1.2. |

## 4. Manual dashboard actions still needed

Because the sandbox cannot reach Render, the owner must do these in the Render dashboard, in order:

1. Create the `go-api-staging` service from the repository's `deploy/render/api.yaml` (Blueprint, or manually with the same settings). Confirm the Dockerfile path and the root build context.
2. Enter the secret variables in section 3.1 (`API_JWT_SECRET`, `GO_FIELD_KEY`, `PGHOST`, `PGUSER`, `PGPASSWORD`) and the origin variables (`API_ALLOWED_ORIGINS`, `API_JWT_ISSUER`).
3. Approve the first deploy. Watch the start log. It should print the migration summary and then `"event":"started"` with `"environment":"production"`.
4. Open `https://<api-service>/health` and expect `{"status":"ok"}`.
5. On the static site (go-yeqi), set the build command `npm run build:web`, publish directory `apps/web/dist`, and `GO_API_BASE_URL` to the API address. Trigger a deploy.
6. Import the airport file (section 2.4) from a workstation.
7. Check the live picker: an exact code, a city, an airport name, and a country.

## 4a. Test-only psql

`psql` is kept only for tests and never for the running service or the migration runner:
- SQL test files in `supabase/tests/` and the runner `scripts/test-db.sh`.
- Concurrency scripts (`scripts/test-*-concurrency.sh`) and the Phase 1 verification (`scripts/ci/verify-phase1.sh`).
- The CI check `psql-absent-from-path` and `runtime-free-of-psql` prove the API, the worker, the migration runner and the Docker image start without it.

A workstation that runs those tests needs the PostgreSQL client. Nothing deployed needs it.

## 5. What was verified locally, and how

- Start-up check: before it accepts requests, the API runs one read-only `select 1` against the database. If the connection or authentication fails, the process prints the SQLSTATE (or the connection category, when there is none) and exits 1. It runs no migration and writes nothing. `/health` checks only that the process is serving; it does not query the database.
- Operational logs: an unexpected 500 writes one JSON line to stderr: `event` `http_5xx`, `status`, `requestId`, `errorClass`, and the SQLSTATE or a fixed category when there is one. The client receives `{"error":"internal_error"}` and an `X-Request-Id` header with the same ID. Lines never contain messages, SQL, passwords, tokens, connection strings or request data.
- Phase 1 driver verification (`.github/workflows/api-pg-driver.yml`, `scripts/ci/verify-phase1.sh`): runs in CI against a disposable PostgreSQL 17 server with TLS and verified CA. It checks the clean install, the exact `pg` pin, unit tests, migrations, the database suite, the pooled adapter (errors, timeouts, recovery, TLS), startup and worker with no psql on PATH, the Docker image, and that the frontend bundle and search service contain no driver. Results are published to the `ci-reports` branch. CI does not connect to Supabase.
- Migration runner (`scripts/migrate.mjs`): applies all 20 migrations on an empty database; a second run applies none; `--check` changes nothing, including when the ledger is absent; `--baseline` accepts only the six verified names; an edited applied migration is refused; a failing migration rolls back completely and leaves no record; a six-migration database reconciles and then receives the rest. `scripts/migrate.test.mjs`, run by `scripts/test-db.sh`.
- API production start: `GO_ENVIRONMENT=production` with the production start command (migrate, then serve). `/health` returns 200. CORS allows the listed origin and no other. Airport search returns 503 before import and exact results after it.
- Importer: repeat runs are idempotent, a file with a different checksum is refused, and classifications match the counts in section 2.
- Web: the production build reads `GO_API_BASE_URL`, adds that origin to the Content Security Policy, refuses an `http://` origin, and treats blank variables as unset.
- Not verified: the Docker image build (no daemon), the Render services, the live site, and the Supabase project itself.
