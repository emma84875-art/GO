#!/usr/bin/env bash
# Runs the database checks against disposable local PostgreSQL databases.
# Requires psql and a reachable server. Set PGHOST, PGPORT and PGUSER as needed.
# Never point this at a real or shared database: it drops and recreates TEST_DB and ROUNDTRIP_DB.
set -euo pipefail

TEST_DB="${TEST_DB:-booking_test}"
ROUNDTRIP_DB="${ROUNDTRIP_DB:-booking_roundtrip_test}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIFECYCLE_MIGRATION="20261126000000_booking_lifecycle.sql"
LIFECYCLE_ROLLBACK="${ROOT}/supabase/rollbacks/20261126000000_booking_lifecycle.down.sql"
LEDGER_MIGRATION="20261127000000_operation_ledger.sql"
LEDGER_ROLLBACK="${ROOT}/supabase/rollbacks/20261127000000_operation_ledger.down.sql"
AUTHORITY_MIGRATION="20261129000000_payment_authority.sql"
AUTHORITY_ROLLBACK="${ROOT}/supabase/rollbacks/20261129000000_payment_authority.down.sql"
GUARDS_MIGRATION="20261130000000_payment_guards.sql"
GUARDS_ROLLBACK="${ROOT}/supabase/rollbacks/20261130000000_payment_guards.down.sql"
FULFIL_MIGRATION="20261201000000_fulfilment_authority.sql"
FULFIL_ROLLBACK="${ROOT}/supabase/rollbacks/20261201000000_fulfilment_authority.down.sql"
HOLDS_MIGRATION="20261215000000_application_holds.sql"
HOLDS_ROLLBACK="${ROOT}/supabase/rollbacks/20261215000000_application_holds.down.sql"
FLIGHT_MIGRATION="20261216000000_flight_bookings.sql"
FLIGHT_ROLLBACK="${ROOT}/supabase/rollbacks/20261216000000_flight_bookings.down.sql"
CANCEL_MIGRATION="20261217000000_flight_booking_cancel.sql"
CANCEL_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000000_flight_booking_cancel.down.sql"
IDEMPOTENCY_MIGRATION="20261217000100_idempotency_records.sql"
IDEMPOTENCY_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000100_idempotency_records.down.sql"
HOTEL_MIGRATION="20261217000200_hotel_bookings.sql"
HOTEL_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000200_hotel_bookings.down.sql"
CAR_MIGRATION="20261217000300_car_rentals.sql"
CAR_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000300_car_rentals.down.sql"
CAR_TIME_MIGRATION="20261217000400_car_rental_local_times.sql"
CAR_TIME_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000400_car_rental_local_times.down.sql"
AIRPORT_MIGRATION="20261217000500_airport_catalogue.sql"
AIRPORT_ROLLBACK="${ROOT}/supabase/rollbacks/20261217000500_airport_catalogue.down.sql"
AIRPORT_PERMISSIONS_MIGRATION="20261217000600_airport_catalogue_permissions.sql"
AIRPORT_SAMPLE="${ROOT}/packages/airports/test/fixtures/airports-sample.csv"
AIRPORT_SECOND="${ROOT}/packages/airports/test/fixtures/airports-second.csv"

for name in "${TEST_DB}" "${ROUNDTRIP_DB}"; do
  if [[ "${name}" != *test* ]]; then
    echo "Refusing to run: database names must contain the word 'test' (got '${name}')." >&2
    exit 1
  fi
done

PSQL=(psql -v ON_ERROR_STOP=1 -q)
# Migration files hold no transaction control. Each one runs in a single transaction (-1), exactly as scripts/migrate.mjs
# runs it, so a failure here and a failure in production leave the same database behind.
MIGRATE_PSQL=("${PSQL[@]}" -1)

# Creates a fresh database with the shim and every migration applied, in filename order.
build_database() {
  local name="$1"
  "${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS ${name};" -c "CREATE DATABASE ${name};"
  "${PSQL[@]}" -d "${name}" -f "${ROOT}/supabase/tests/00_supabase_shim.sql"
  for migration in "${ROOT}"/supabase/migrations/*.sql; do
    echo "Applying $(basename "${migration}") to ${name}"
    "${MIGRATE_PSQL[@]}" -d "${name}" -f "${migration}"
  done
}

# Publishes the airport sample (real OurAirports rows) into a database through the importer. The importer runs the same
# staging and publication transaction the production import uses.
# The importer's report is checked, not discarded: a run must say "mode":"published" for the fresh database, so a run that
# exits 0 without publishing fails here with the importer's own report instead of later in the catalogue checks.
import_airport_sample() {
  local name="$1" report
  if ! report="$(PGDATABASE="${name}" node --experimental-strip-types --disable-warning=ExperimentalWarning "${ROOT}/scripts/import-airports.mjs" \
    --csv "${AIRPORT_SAMPLE}" --accept-other-file 2>&1)"; then
    echo "Airport import failed for ${name}: ${report}" >&2
    exit 1
  fi
  if [[ "${report}" != *'"mode":"published"'* ]]; then
    echo "Airport import did not publish into ${name}: ${report}" >&2
    exit 1
  fi
}

# 1. Generated migrations match their sources, then the full build, the RLS and constraint checks, the Phase 19.1
#    lifecycle checks and the Phase 19.2 operation ledger checks.
node --disable-warning=ExperimentalWarning "${ROOT}/scripts/generate-booking-lifecycle-sql.mjs" --check
node --disable-warning=ExperimentalWarning "${ROOT}/scripts/generate-operation-ledger-sql.mjs" --check
build_database "${TEST_DB}"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/rls_policies.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/booking_lifecycle.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/operation_ledger.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/payment_authority.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/payment_guards.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/fulfilment_authority.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/application_holds.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/flight_bookings.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/flight_booking_cancel.sql"
"${PSQL[@]}" -d "${TEST_DB}" -f "${ROOT}/supabase/tests/hotel_bookings.sql"

# 2. Rollback round trip on a fresh database. Roll back 19.3 (refused if it holds data), check its objects are gone,
#    re-apply it and re-run its checks, then roll it back again so the older rollbacks can run. Roll back 19.1 guards and
#    authority, then 19.2 (refused if the ledger holds data), check each one's objects are gone, and re-apply them with
#    their checks. Then roll back 19.1 lifecycle, check the legacy model is back, re-apply everything in order and re-run
#    the checks. 19.3 is re-applied last, after the 19.2 and 19.1 objects it depends on.
build_database "${ROUNDTRIP_DB}"
# Milestone 4 car rentals are the newest migration. They are rolled back first, checked, re-applied with their database
# checks, then rolled back again. Their rollback refuses while any car row exists, so it can only run on this fresh database.
# The branch-local time migration sits on top of the car migration, so it is rolled back first.
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CAR_TIME_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CAR_ROLLBACK}"
car_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('car_rental_providers', 'car_rental_policies', 'car_locations', 'car_models', 'car_model_prices', 'car_fleet', 'car_quotes', 'car_reservations', 'car_booking_drivers');")"
if [[ "${car_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the car rental tables to be gone, found ${car_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CAR_MIGRATION}"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CAR_TIME_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/car_rentals.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/car_local_times.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CAR_TIME_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CAR_ROLLBACK}"

# Milestone 3 hotel bookings depend on holds and on the product-neutral idempotency records, so they roll back first.
# Rolled back, re-applied with their checks, then rolled back again so the older rollbacks can run. The idempotency records
# roll back once the hotel rollback has run, and are re-applied before the hotel migration is re-applied. The hotel objects
# are re-applied at the end of this section.
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${HOTEL_ROLLBACK}"
hotel_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('hotel_quotes', 'hotel_reservations', 'hotel_booking_guests', 'hotel_room_inventory');")"
if [[ "${hotel_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the hotel tables to be gone, found ${hotel_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${HOTEL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/hotel_bookings.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${HOTEL_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${IDEMPOTENCY_ROLLBACK}"
idempotency_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'idempotency_records';")"
if [[ "${idempotency_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the idempotency records table to be gone, found ${idempotency_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${IDEMPOTENCY_MIGRATION}"

# Milestone 2 flight cancellation is the newest migration, then flight bookings, then Milestone 1 holds. Each rollback must
# refuse when it holds data.
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CANCEL_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${FLIGHT_ROLLBACK}"
flight_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('flight_quotes', 'booking_passengers', 'flight_idempotency');")"
if [[ "${flight_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the flight tables to be gone, found ${flight_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${FLIGHT_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/flight_bookings.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CANCEL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/flight_booking_cancel.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${CANCEL_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${FLIGHT_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${HOLDS_ROLLBACK}"
holds_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'application_holds';")"
if [[ "${holds_objects}" != "0" ]]; then
  echo "Rollback check failed: expected application_holds to be gone, found ${holds_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${HOLDS_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/application_holds.sql"

"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${FULFIL_ROLLBACK}"
fulfil_functions="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'app_booking_%' or p.proname in ('app_payment_request_refund', 'app_payment_confirm_refund'));")"
if [[ "${fulfil_functions}" != "0" ]]; then
  echo "Rollback check failed: expected the 19.3 functions to be gone, found ${fulfil_functions}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${FULFIL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/fulfilment_authority.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${FULFIL_ROLLBACK}"

"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${GUARDS_ROLLBACK}"
guard_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from pg_trigger where tgname in ('payments_immutable_guard', 'bookings_price_guard') and not tgisinternal;")"
if [[ "${guard_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the payment and booking guards to be gone, found ${guard_objects}." >&2
  exit 1
fi
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${AUTHORITY_ROLLBACK}"
authority_functions="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'app_payment_%';")"
if [[ "${authority_functions}" != "0" ]]; then
  echo "Rollback check failed: expected the payment authority functions to be gone, found ${authority_functions}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${AUTHORITY_MIGRATION}"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${GUARDS_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/payment_authority.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/payment_guards.sql"

"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${LEDGER_ROLLBACK}"
ledger_tables="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('operation_ledger', 'operation_attempts');")"
if [[ "${ledger_tables}" != "0" ]]; then
  echo "Rollback check failed: expected the ledger tables to be gone, found ${ledger_tables}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${LEDGER_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/operation_ledger.sql"

"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${LEDGER_ROLLBACK}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${LIFECYCLE_ROLLBACK}"
legacy_columns="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name in ('reservation_status', 'ticket_status');")"
if [[ "${legacy_columns}" != "2" ]]; then
  echo "Rollback check failed: expected 2 legacy booking columns, found ${legacy_columns}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${LIFECYCLE_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/booking_lifecycle.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/payment_guards.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${LEDGER_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/operation_ledger.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${FULFIL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/fulfilment_authority.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${FLIGHT_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/flight_bookings.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CANCEL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/flight_booking_cancel.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${HOTEL_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/hotel_bookings.sql"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CAR_MIGRATION}"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${CAR_TIME_MIGRATION}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/car_rentals.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/car_local_times.sql"

# 2b. Airport catalogue: rolled back on a fresh schema (nothing published yet), checked as gone, re-applied, the real
#     source sample imported through the importer, its checks run, and a published catalogue must refuse rollback.
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${AIRPORT_ROLLBACK}"
airport_objects="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('airports', 'airport_staging', 'airport_dataset_versions', 'airport_catalogue_pointer')")"
if [[ "${airport_objects}" != "0" ]]; then
  echo "Rollback check failed: expected the airport tables to be gone, found ${airport_objects}." >&2
  exit 1
fi
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${AIRPORT_MIGRATION}"
"${MIGRATE_PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/migrations/${AIRPORT_PERMISSIONS_MIGRATION}"
import_airport_sample "${ROUNDTRIP_DB}"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/airport_catalogue.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/airport_permissions.sql"
"${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${ROOT}/supabase/tests/security_advisor.sql"
if "${PSQL[@]}" -d "${ROUNDTRIP_DB}" -f "${AIRPORT_ROLLBACK}" > /dev/null 2>&1; then
  echo "Rollback check failed: a published airport catalogue was rolled back." >&2
  exit 1
fi
# A second file replaces the first: the old version is retired and its airport rows are removed.
PGDATABASE="${ROUNDTRIP_DB}" node --experimental-strip-types --disable-warning=ExperimentalWarning "${ROOT}/scripts/import-airports.mjs" \
  --csv "${AIRPORT_SECOND}" --accept-other-file > /dev/null
retire_check="$("${PSQL[@]}" -d "${ROUNDTRIP_DB}" -At -c "select (select count(*) from public.airport_dataset_versions where status = 'published') || ',' || (select count(*) from public.airport_dataset_versions where status = 'retired') || ',' || (select count(*) from public.airports) || ',' || (select count(*) from public.airport_staging)")"
if [[ "${retire_check}" != "1,1,1,0" ]]; then
  echo "Publication check failed: expected one published, one retired, one airport row and no staging rows, found ${retire_check}." >&2
  exit 1
fi

# 3. Concurrency: parallel sessions against their own disposable database.
LEDGER_DB="${LEDGER_DB:-booking_ledger_concurrency_test}" bash "${ROOT}/scripts/test-ledger-concurrency.sh"
HOLD_DB="${HOLD_DB:-booking_hold_concurrency_test}" bash "${ROOT}/scripts/test-hold-expiry-concurrency.sh"
HOTEL_CONCURRENCY_DB="${HOTEL_CONCURRENCY_DB:-booking_hotel_concurrency_test}" bash "${ROOT}/scripts/test-hotel-inventory-concurrency.sh"
CAR_CONCURRENCY_DB="${CAR_CONCURRENCY_DB:-booking_car_concurrency_test}" bash "${ROOT}/scripts/test-car-rental-concurrency.sh"

# 4. Application checks: the TypeScript execution paths against the disposable test database (payments, durable fulfilment). Restart checks run
#    the order worker in separate processes, so no in-memory state survives between runs.
LEDGER_INTEGRATION=1 PGDATABASE="${TEST_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/packages/operations/test/postgres-ledger.integration.test.ts"
LEDGER_INTEGRATION=1 PGDATABASE="${TEST_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/packages/app/test/app.integration.test.ts"
LEDGER_INTEGRATION=1 PGDATABASE="${TEST_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/packages/fulfilment/test/fulfilment.integration.test.ts"

# 5. Milestone 2 and 3 API integration: the HTTP API against its own disposable database, built from every migration.
API_DB="${API_DB:-booking_api_test}"
build_database "${API_DB}"
import_airport_sample "${API_DB}"
API_INTEGRATION=1 PGDATABASE="${API_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/apps/api/test/api.integration.test.ts"
API_INTEGRATION=1 PGDATABASE="${API_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/apps/api/test/hotel.integration.test.ts"
API_INTEGRATION=1 PGDATABASE="${API_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/apps/api/test/car-rental.integration.test.ts"
API_INTEGRATION=1 PGDATABASE="${API_DB}" node --disable-warning=ExperimentalWarning --test "${ROOT}/apps/api/test/airport.integration.test.ts"

# 6. Migration runner: the explicit baseline, the read-only check, transactional apply, checksum refusal, concurrency, and
#    the reconciliation of a database that already holds the first six migrations (scripts/migrate.test.mjs).
MIGRATE_TEST_PREFIX="${MIGRATE_TEST_PREFIX:-booking_migrate}" node --experimental-strip-types --disable-warning=ExperimentalWarning --test "${ROOT}/scripts/migrate.test.mjs"

echo "Database checks passed."
