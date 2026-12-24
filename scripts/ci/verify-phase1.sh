#!/usr/bin/env bash
# Phase 1 verification for the pooled PostgreSQL driver. Runs in CI against a disposable PostgreSQL 17 server with TLS
# (see .github/workflows/api-pg-driver.yml). Every check writes PASS or FAIL to the report, and whether it actually ran.
# Nothing here connects to Supabase. Secrets are generated per run and never printed.
#
# Required environment: PGHOST, PGPORT, PGUSER, PGPASSWORD, PGSSLMODE=verify-full, PGSSLROOTCERT, GO_TLS_WRONG_CA,
# and REPORT (path of the report file). The database names used here contain "test".
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
: "${REPORT:?set REPORT}"
LOGS="${LOGS:-$(dirname "$REPORT")/logs}"
mkdir -p "$LOGS"
: > "$REPORT"
FAILED=0
NODE_BIN_DIR="$(dirname "$(readlink -f "$(command -v node)")")"
MIGRATE_DB="booking_phase1_migrate_test"
API_DB="booking_phase1_api_test"
NODE_FLAGS=(--experimental-strip-types --disable-warning=ExperimentalWarning)

record() { printf '%s\n' "$*" >> "$REPORT"; }

# step <name> <command...>: runs the command, logs its output, records PASS or FAIL.
step() {
  local name="$1"; shift
  if "$@" > "$LOGS/$name.log" 2>&1; then
    record "PASS  $name"
  else
    record "FAIL  $name (see logs/$name.log, last lines below)"
    tail -n 25 "$LOGS/$name.log" | sed 's/^/      /' >> "$REPORT"
    FAILED=1
  fi
}

export API_JWT_SECRET="$(openssl rand -hex 32)"
export GO_FIELD_KEY="$(openssl rand -base64 32)"
# The API and worker environment: only the node binary's directory on PATH, so no psql can be started. Secrets are generated
# above and never printed. Each call adds PORT and PGDATABASE after this array.
app_env=(env -i PATH="$NODE_BIN_DIR" HOME="$HOME" GO_ENVIRONMENT=production API_ALLOWED_ORIGINS=https://go-web.example.test
  API_JWT_ISSUER=https://issuer.example.test API_JWT_SECRET="$API_JWT_SECRET" GO_FIELD_KEY="$GO_FIELD_KEY" GO_FIELD_KEY_ID=k1
  FLIGHT_SUPPLIER=none HOTEL_CATALOGUE=none CAR_RENTAL_CATALOGUE=none
  PGHOST="$PGHOST" PGPORT="$PGPORT" PGUSER="$PGUSER" PGPASSWORD="$PGPASSWORD" PGSSLMODE="$PGSSLMODE" PGSSLROOTCERT="$PGSSLROOTCERT")

record "CONTEXT node=$(node -v) npm=$(npm -v) psql=$(psql --version 2>/dev/null | head -1)"
record "CONTEXT server=$(psql -X -A -t -d postgres -c 'show server_version' 2>/dev/null) ssl=$(psql -X -A -t -d postgres -c 'select ssl from pg_stat_ssl where pid = pg_backend_pid()' 2>/dev/null)"
record "CONTEXT pg_dependency=$(node -p "require('./apps/api/package.json').dependencies?.pg ?? 'absent'")"

# ---- 1. dependency installation
if [[ -f apps/api/package-lock.json ]]; then
  step clean-install bash -c 'cd apps/api && rm -rf node_modules && npm ci --no-audit --no-fund'
  step lock-pins-exact-pg node -e "
    const p = require('./apps/api/package.json'); const l = require('./apps/api/package-lock.json');
    const v = p.dependencies?.pg; const e = l.packages?.['node_modules/pg'];
    if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error('pg is not an exact version: ' + v);
    if (!e || e.version !== v) throw new Error('lockfile version does not match package.json');
    if (!/^sha512-/.test(e.integrity || '')) throw new Error('lockfile entry has no sha512 integrity');
    console.log('pg ' + v + ' integrity ' + e.integrity.slice(0, 16) + '...');"
else
  record "FAIL  clean-install (apps/api/package-lock.json is missing: resolve it first)"
  FAILED=1
fi

# ---- 2. unit tests (no database)
step unit-tests npm run test:unit

# ---- 3. migration runner on a fresh disposable database, through pg, with no psql
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS ${MIGRATE_DB};" -c "CREATE DATABASE ${MIGRATE_DB};" >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d "$MIGRATE_DB" -f supabase/tests/00_supabase_shim.sql >/dev/null 2>&1
step migrate-apply-fresh bash -c "env -i PATH='$NODE_BIN_DIR' HOME='$HOME' PGHOST='$PGHOST' PGPORT='$PGPORT' PGUSER='$PGUSER' PGPASSWORD='$PGPASSWORD' PGSSLMODE='$PGSSLMODE' PGSSLROOTCERT='$PGSSLROOTCERT' PGDATABASE='$MIGRATE_DB' node ${NODE_FLAGS[*]} scripts/migrate.mjs > '$LOGS/migrate-apply.json'"
step migrate-idempotent bash -c "env -i PATH='$NODE_BIN_DIR' HOME='$HOME' PGHOST='$PGHOST' PGPORT='$PGPORT' PGUSER='$PGUSER' PGPASSWORD='$PGPASSWORD' PGSSLMODE='$PGSSLMODE' PGSSLROOTCERT='$PGSSLROOTCERT' PGDATABASE='$MIGRATE_DB' node ${NODE_FLAGS[*]} scripts/migrate.mjs > '$LOGS/migrate-again.json' && node -e \"const j=require('$LOGS/migrate-again.json'); if (j.applied.length !== 0) throw new Error('second run applied '+j.applied.length)\""
step migrate-check bash -c "env -i PATH='$NODE_BIN_DIR' HOME='$HOME' PGHOST='$PGHOST' PGPORT='$PGPORT' PGUSER='$PGUSER' PGPASSWORD='$PGPASSWORD' PGSSLMODE='$PGSSLMODE' PGSSLROOTCERT='$PGSSLROOTCERT' PGDATABASE='$MIGRATE_DB' node ${NODE_FLAGS[*]} scripts/migrate.mjs --check > '$LOGS/migrate-check.json' && node -e \"const j=require('$LOGS/migrate-check.json'); if (j.pending.length !== 0) throw new Error('pending after apply: '+j.pending.length)\""
record "INFO  migrate-apply output: $(cat "$LOGS/migrate-apply.json" 2>/dev/null | head -c 300)"

# ---- 4. the full database suite (SQL checks, migration runner tests, concurrency, harness-driven integration tests)
step db-suite bash scripts/test-db.sh

# ---- 5. the pooled adapter against the disposable database
step adapter-integration bash -c "PG_ADAPTER_INTEGRATION=1 PGDATABASE='$MIGRATE_DB' node ${NODE_FLAGS[*]} --test --test-concurrency=1 apps/api/test/pg-runtime.integration.test.ts apps/api/test/executor-compat.integration.test.ts"

# ---- 6. API startup, health, expiry worker and migrations with no psql on PATH
psql -X -q -d postgres -c "DROP DATABASE IF EXISTS ${API_DB};" -c "CREATE DATABASE ${API_DB};" >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d "$API_DB" -f supabase/tests/00_supabase_shim.sql >/dev/null 2>&1
step migrate-for-api env -i PATH="$NODE_BIN_DIR" HOME="$HOME" PGHOST="$PGHOST" PGPORT="$PGPORT" PGUSER="$PGUSER" PGPASSWORD="$PGPASSWORD" \
  PGSSLMODE="$PGSSLMODE" PGSSLROOTCERT="$PGSSLROOTCERT" PGDATABASE="$API_DB" node "${NODE_FLAGS[@]}" scripts/migrate.mjs
step psql-absent-from-path env -i PATH="$NODE_BIN_DIR" /bin/sh -c 'command -v psql && exit 1 || exit 0'

worker_run() {
  "${app_env[@]}" PORT=3998 PGDATABASE="$API_DB" node "${NODE_FLAGS[@]}" apps/api/src/expire-worker.ts > "$LOGS/worker.json" || return 1
  node -e "const j = require('$LOGS/worker.json'); if (j.event !== 'expiry_pass') throw new Error('no expiry_pass line')"
}
step worker-without-psql worker_run

api_smoke() {
  "${app_env[@]}" PORT=3997 PGDATABASE="$API_DB" node "${NODE_FLAGS[@]}" apps/api/src/main.ts > "$LOGS/api.log" 2>&1 &
  local pid=$! ok=0 code=0 i
  for i in $(seq 1 60); do
    if curl -fsS http://127.0.0.1:3997/health 2>/dev/null | grep -q '"status":"ok"'; then ok=1; break; fi
    sleep 0.25
  done
  kill -TERM "$pid" 2>/dev/null
  wait "$pid"; code=$?
  if [[ "$ok" != 1 ]]; then echo 'health did not return ok'; cat "$LOGS/api.log"; return 1; fi
  if [[ "$code" != 0 ]]; then echo "api exit status $code"; cat "$LOGS/api.log"; return 1; fi
  if grep -qi 'psql' "$LOGS/api.log"; then echo 'api log mentions psql'; return 1; fi
  if ! grep -q '"event":"database_check","result":"ok"' "$LOGS/api.log"; then echo 'the start-up database check did not run'; return 1; fi
  return 0
}
step api-start-health-shutdown api_smoke

# Fail-closed start-up: the API must exit non-zero, promptly, and print no secret, when the database check fails.
# Each run is wrapped in timeout 60 so a hang is a failure, not a stuck job (timeout exits 124).
startup_must_fail() {
  local label="$1" secret="$2"; shift 2
  local out="$LOGS/$label.run.log" code=0
  timeout 60 "$@" > "$out" 2>&1 || code=$?
  if [[ "$code" == 0 || "$code" == 124 ]]; then echo "exit status $code (expected a prompt non-zero exit)"; return 1; fi
  if grep -q '"event":"started"' "$out"; then echo 'the API started listening despite the failed check'; return 1; fi
  if [[ -n "$secret" ]] && grep -qF -- "$secret" "$out"; then echo 'the start-up output contains a secret'; return 1; fi
  if grep -qi 'password authentication\|select 1' "$out"; then echo 'driver or SQL text reached the start-up output'; return 1; fi
  return 0
}
startup_invalid_credentials() {
  local wrong="wrong-$(openssl rand -hex 12)"
  startup_must_fail startup-invalid-credentials "$wrong" \
    "${app_env[@]}" PGPASSWORD="$wrong" PORT=3996 PGDATABASE="$API_DB" node "${NODE_FLAGS[@]}" apps/api/src/main.ts || return 1
  grep -q 'SQLSTATE 28P01' "$LOGS/startup-invalid-credentials.run.log" || { echo 'the failure did not name SQLSTATE 28P01'; return 1; }
}
startup_db_unavailable() {
  startup_must_fail startup-db-unavailable "" \
    "${app_env[@]}" PGPORT=1 PORT=3995 PGDATABASE="$API_DB" node "${NODE_FLAGS[@]}" apps/api/src/main.ts || return 1
  grep -q 'no SQLSTATE' "$LOGS/startup-db-unavailable.run.log" || { echo 'the failure did not report the connection category'; return 1; }
}
step startup-invalid-credentials startup_invalid_credentials
step startup-db-unavailable startup_db_unavailable

# ---- 7. the runtime files never start psql or import the test helper
runtime_free_of_psql() {
  ! grep -nE "spawn|execFile|'psql'|psqlExecutor" apps/api/src/main.ts apps/api/src/expire-worker.ts apps/api/src/pg-config.ts \
    apps/api/src/pg-executor.ts apps/api/src/pg-runtime.ts scripts/migrate.mjs
}
step runtime-free-of-psql runtime_free_of_psql

# ---- 8. the frontend build is unchanged and bundles no driver; the search service imports no driver
DRIVER_PATTERN='from .pg.|require\(.pg.\)|pg-runtime|node-postgres'
frontend_check() {
  npm run build:web || return 1
  if grep -rlE "$DRIVER_PATTERN" apps/web/dist; then echo 'driver found in the frontend build'; return 1; fi
  if grep -rlE "$DRIVER_PATTERN" apps/search/src; then echo 'driver imported by the search service'; return 1; fi
  return 0
}
step frontend-build-and-search frontend_check

record "DONE failed=$FAILED"
exit "$FAILED"
