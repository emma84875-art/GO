#!/usr/bin/env bash
# Concurrency checks for application hold expiry (Milestone 1). Parallel workers run app_hold_expire_due against one
# disposable database. Each due hold must be expired exactly once, and live holds must never be touched.
# Never point this at a real or shared database: it drops and recreates HOLD_DB.
set -euo pipefail

HOLD_DB="${HOLD_DB:-booking_hold_concurrency_test}"
WORKERS="${WORKERS:-12}"
DUE="${DUE:-20}"
LIVE="${LIVE:-5}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL=(psql -v ON_ERROR_STOP=1 -q)

if [[ "${HOLD_DB}" != *test* ]]; then
  echo "Refusing to run: the database name must contain the word 'test' (got '${HOLD_DB}')." >&2
  exit 1
fi

"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS ${HOLD_DB};" -c "CREATE DATABASE ${HOLD_DB};"
"${PSQL[@]}" -d "${HOLD_DB}" -f "${ROOT}/supabase/tests/00_supabase_shim.sql"
for migration in "${ROOT}"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -d "${HOLD_DB}" -f "${migration}"
done

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

# Seed: DUE holds backdated past their 15 minutes, LIVE holds created now. Backdating needs triggers off.
USER_ID="00000000-0000-0000-0000-0000000015c1"
"${PSQL[@]}" -d "${HOLD_DB}" -c "insert into auth.users (id) values ('${USER_ID}');"
cat > "${WORK_DIR}/seed.sql" <<SQL
insert into public.application_holds (user_id, product_type, offer_ref)
  select '${USER_ID}', 'flight', 'due-' || g from generate_series(1, ${DUE}) g;
insert into public.application_holds (user_id, product_type, offer_ref)
  select '${USER_ID}', 'hotel', 'live-' || g from generate_series(1, ${LIVE}) g;
set session_replication_role = replica;
update public.application_holds
   set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
 where offer_ref like 'due-%';
SQL
"${PSQL[@]}" -d "${HOLD_DB}" -f "${WORK_DIR}/seed.sql"

# Each worker repeatedly claims batches of 3 until the database reports nothing left to expire.
for i in $(seq 1 "${WORKERS}"); do
  (
    total=0
    for _ in $(seq 1 200); do
      n="$(psql -At -d "${HOLD_DB}" -v ON_ERROR_STOP=1 -c "select public.app_hold_expire_due(3);")"
      if [[ "${n}" == "0" ]]; then break; fi
      total=$((total + n))
    done
    echo "${total}" > "${WORK_DIR}/worker-${i}.out"
  ) &
done
wait

claimed=0
for f in "${WORK_DIR}"/worker-*.out; do
  claimed=$((claimed + $(cat "${f}")))
done

expired="$(psql -At -d "${HOLD_DB}" -c "select count(*) from public.application_holds where status = 'expired';")"
expired_twice="$(psql -At -d "${HOLD_DB}" -c "select count(*) from public.application_holds where status = 'expired' and closed_at is null;")"
live_active="$(psql -At -d "${HOLD_DB}" -c "select count(*) from public.application_holds where status = 'active' and offer_ref like 'live-%';")"
live_touched="$(psql -At -d "${HOLD_DB}" -c "select count(*) from public.application_holds where offer_ref like 'live-%' and status <> 'active';")"

if [[ "${claimed}" != "${DUE}" || "${expired}" != "${DUE}" || "${expired_twice}" != "0" ]]; then
  echo "Hold expiry check failed: workers claimed ${claimed}, expired rows ${expired}, unclosed expired ${expired_twice}; expected ${DUE} each." >&2
  exit 1
fi
if [[ "${live_active}" != "${LIVE}" || "${live_touched}" != "0" ]]; then
  echo "Hold expiry check failed: live holds were touched (active ${live_active}, touched ${live_touched})." >&2
  exit 1
fi
echo "PASS concurrent hold expiry: ${WORKERS} workers expired ${DUE} due holds exactly once; ${LIVE} live holds untouched"
