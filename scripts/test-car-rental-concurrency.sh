#!/usr/bin/env bash
# Car rental fleet availability and expiry under real concurrency. Runs parallel psql sessions against a disposable database
# built from every migration:
#   1. Six customers race for two economy manuals at Lagos airport for the same period. Exactly two must get a quote and four
#      must be refused with GO040. Afterwards no branch and model may be over-committed.
#   2. Three expiry workers race over two lapsed car rental bookings. Together they must expire exactly two.
# Set CAR_CONCURRENCY_DB to choose the database name (it must contain 'test').
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="${CAR_CONCURRENCY_DB:-booking_car_concurrency_test}"
case "${DB}" in
  *test*) ;;
  *) echo "Refusing to run: database names must contain the word 'test' (got '${DB}')." >&2; exit 1 ;;
esac

PSQL=(psql -X -v ON_ERROR_STOP=1 -q)
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS ${DB};" -c "CREATE DATABASE ${DB};"
"${PSQL[@]}" -d "${DB}" -f "${ROOT}/supabase/tests/00_supabase_shim.sql"
for migration in "${ROOT}"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -d "${DB}" -f "${migration}"
done

USERS=()
for n in 1 2 3 4 5 6; do USERS+=("00000000-0000-0000-0000-0000000e000${n}"); done
ids="$(printf "('%s')," "${USERS[@]}")"
"${PSQL[@]}" -d "${DB}" -c "insert into auth.users (id) values ${ids%,};" -c "insert into public.profiles (id) select id from auth.users on conflict do nothing;"

LEAD='[{"role": "lead", "ageAtPickup": 36, "licenceMonthsAtPickup": 144, "licenceCountry": "NG", "licenceValidOnReturn": true}]'
LEAD_SEALED='[{"role": "lead", "ageAtPickup": 36, "licenceMonthsAtPickup": 144, "licenceCountry": "NG", "licenceValidOnReturn": true, "firstNameSealed": "sealed-first", "lastNameSealed": "sealed-last", "dateOfBirthSealed": "sealed-dob", "licenceNumberSealed": "sealed-licence", "licenceIssuedSealed": "sealed-issued", "licenceExpiresSealed": "sealed-expires"}]'

# 1. Race for the last two vehicles. VERBOSITY=verbose makes psql print the SQLSTATE, so a refusal shows its code.
for n in 1 2 3 4 5 6; do
  key="car-race-key-${n}"
  hash="$(printf '%064d' "${n}")"
  (
    "${PSQL[@]}" -At -v VERBOSITY=verbose -d "${DB}" -c "select public.app_car_quote_create('${USERS[$((n-1))]}', '${key}', '${hash}',
      'offer-car-race-${n}', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-04-01', '09:00', '2027-04-03', '09:00',
      false, '${LEAD}');" >"${WORK}/race-${n}.out" 2>&1 || true
  ) &
done
wait

quoted="$(grep -l '"quoteId"' "${WORK}"/race-*.out | wc -l | tr -d ' ')"
refused="$(grep -l 'GO040' "${WORK}"/race-*.out | wc -l | tr -d ' ')"
if [[ "${quoted}" != "2" || "${refused}" != "4" ]]; then
  echo "Car fleet race failed: expected 2 quotes and 4 GO040 refusals, got ${quoted} and ${refused}." >&2
  exit 1
fi
free="$("${PSQL[@]}" -At -d "${DB}" -c "select public.car_availability('lagos_airport', 'economy_manual', '2027-04-01 09:00 Africa/Lagos', '2027-04-03 09:00 Africa/Lagos');")"
if [[ "${free}" != "0" ]]; then
  echo "Car fleet race failed: expected no economy manuals left, found ${free}." >&2
  exit 1
fi
over="$("${PSQL[@]}" -At -d "${DB}" -c "select count(*) from (select count(*) taken from public.car_live_reservations where location_id = 'lagos_airport' and model_id = 'economy_manual' and period && tstzrange('2027-04-01 09:00 Africa/Lagos', '2027-04-03 09:00 Africa/Lagos', '[)')) t, (select sum(units) units from public.car_fleet where location_id = 'lagos_airport' and model_id = 'economy_manual') f where t.taken > f.units;")"
if [[ "${over}" != "0" ]]; then
  echo "Car fleet race failed: a vehicle model is over-committed." >&2
  exit 1
fi
echo "car fleet race: 2 quoted, 4 refused, no over-commitment"

# 2. Expiry race. Two bookings in July, moved past their hold window (triggers off, as in the other checks), then three
#    workers run at once. Each lapsed booking must be counted exactly once.
for n in 1 2; do
  quote="$("${PSQL[@]}" -At -d "${DB}" -c "select (public.app_car_quote_create('${USERS[$((n-1))]}', 'car-expire-quote-${n}', '$(printf '%064d' $((n+100)))',
    'offer-car-expire-${n}', '{}', 'london_stpancras', 'london_stpancras', 'economy_manual', '2027-07-0${n}', '09:00', '2027-07-0$((n+2))', '09:00',
    false, '${LEAD}')->>'quoteId');")"
  "${PSQL[@]}" -At -d "${DB}" -c "select public.app_car_booking_create('${USERS[$((n-1))]}', 'car-expire-book-${n}', '$(printf '%064d' $((n+200)))',
    gen_random_uuid(), '${quote}', '${LEAD_SEALED}');" >/dev/null
done
"${PSQL[@]}" -d "${DB}" -c "set session_replication_role = replica;" \
  -c "update public.bookings set hold_expires_at = now() - interval '1 minute' where product_type = 'car_rental';" >/dev/null
for n in 1 2 3; do
  ("${PSQL[@]}" -At -d "${DB}" -c "select public.app_car_expire(10);" >"${WORK}/expire-${n}.out" 2>&1 || true) &
done
wait
expired="$(cat "${WORK}"/expire-*.out | awk -F'"bookingsExpired": ' 'NF>1 {split($2, a, /[^0-9]/); s += a[1]} END {print s + 0}')"
if [[ "${expired}" != "2" ]]; then
  echo "Car expiry race failed: expected exactly 2 bookings expired across workers, got ${expired}." >&2
  exit 1
fi
echo "car expiry race: 2 bookings expired once across 3 workers"
echo "Car rental concurrency checks passed."
