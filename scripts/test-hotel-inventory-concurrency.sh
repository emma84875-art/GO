#!/usr/bin/env bash
# Hotel room inventory and expiry under real concurrency. Runs parallel psql sessions against a disposable database built from
# every migration:
#   1. Six customers race for three standard doubles on the same night. Exactly three must get a quote and three must be
#      refused with GO040. Afterwards no night may be over-committed.
#   2. Three expiry workers race over two lapsed hotel bookings. Together they must expire exactly two, never more.
# Set HOTEL_CONCURRENCY_DB to choose the database name (it must contain 'test').
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="${HOTEL_CONCURRENCY_DB:-booking_hotel_concurrency_test}"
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
for n in 1 2 3 4 5 6; do USERS+=("00000000-0000-0000-0000-0000000d000${n}"); done
ids="$(printf "('%s')," "${USERS[@]}")"
"${PSQL[@]}" -d "${DB}" -c "insert into auth.users (id) values ${ids%,};" -c "insert into public.profiles (id) select id from auth.users on conflict do nothing;"

# 1. Race for the last rooms. VERBOSITY=verbose makes psql print the SQLSTATE, so a refusal shows its code.
for n in 1 2 3 4 5 6; do
  key="race-key-${n}-000000"
  hash="$(printf '%064d' "${n}")"
  (
    "${PSQL[@]}" -At -v VERBOSITY=verbose -d "${DB}" -c "select public.app_hotel_quote_create('${USERS[$((n-1))]}', '${key}', '${hash}',
      'offer-race-${n}', '{}', 'fixture_lagos_marina', 'standard_double', '2027-04-01', '2027-04-02', 1, 1, '[]', 'NGN', 1, '{}');" \
      >"${WORK}/race-${n}.out" 2>&1 || true
  ) &
done
wait

quoted="$(grep -l '"quoteId"' "${WORK}"/race-*.out | wc -l | tr -d ' ')"
refused="$(grep -l 'GO040' "${WORK}"/race-*.out | wc -l | tr -d ' ')"
if [[ "${quoted}" != "3" || "${refused}" != "3" ]]; then
  echo "Hotel inventory race failed: expected 3 quotes and 3 GO040 refusals, got ${quoted} and ${refused}." >&2
  exit 1
fi
free="$("${PSQL[@]}" -At -d "${DB}" -c "select public.app_hotel_availability('fixture_lagos_marina', 'standard_double', '2027-04-01', '2027-04-02');")"
if [[ "${free}" != "0" ]]; then
  echo "Hotel inventory race failed: expected no rooms left, found ${free}." >&2
  exit 1
fi
over="$("${PSQL[@]}" -At -d "${DB}" -c "select count(*) from (select night, sum(rooms) taken from public.hotel_live_reservations where property_id = 'fixture_lagos_marina' and room_type_id = 'standard_double' group by night) t, public.hotel_room_inventory i where i.property_id = 'fixture_lagos_marina' and i.room_type_id = 'standard_double' and t.taken > i.capacity_rooms;")"
if [[ "${over}" != "0" ]]; then
  echo "Hotel inventory race failed: a night is over-committed." >&2
  exit 1
fi
echo "hotel inventory race: 3 quoted, 3 refused, no over-commitment"

# 2. Expiry race. Two London bookings, moved past their hold window (triggers off, as in the other checks), then three
#    workers run at once. Each lapsed booking must be counted exactly once.
for n in 1 2; do
  "${PSQL[@]}" -At -d "${DB}" -c "select public.app_hotel_quote_create('${USERS[$((n-1))]}', 'expire-quote-${n}-000000', '$(printf '%064d' $((n+100)))',
    'offer-expire-${n}', '{}', 'fixture_london_river', 'classic_double', '2027-05-01', '2027-05-02', 1, 1, '[]', 'GBP', 1, '{}');" >/dev/null
  quote="$("${PSQL[@]}" -At -d "${DB}" -c "select hold_id from public.hotel_quotes where check_in = '2027-05-01' and user_id = '${USERS[$((n-1))]}';")"
  "${PSQL[@]}" -At -d "${DB}" -c "select public.app_hotel_booking_create('${USERS[$((n-1))]}', 'expire-book-${n}-000000', '$(printf '%064d' $((n+200)))',
    gen_random_uuid(), '${quote}', 'a', 'b');" >/dev/null
done
"${PSQL[@]}" -d "${DB}" -c "set session_replication_role = replica;" \
  -c "update public.bookings set hold_expires_at = now() - interval '1 minute' where product_type = 'hotel';" >/dev/null
for n in 1 2 3; do
  ("${PSQL[@]}" -At -d "${DB}" -c "select public.app_hotel_expire(10);" >"${WORK}/expire-${n}.out" 2>&1 || true) &
done
wait
expired="$(cat "${WORK}"/expire-*.out | awk -F'"bookingsExpired": ' 'NF>1 {split($2, a, /[^0-9]/); s += a[1]} END {print s + 0}')"
if [[ "${expired}" != "2" ]]; then
  echo "Hotel expiry race failed: expected exactly 2 bookings expired across workers, got ${expired}." >&2
  exit 1
fi
echo "hotel expiry race: 2 bookings expired once across 3 workers"
echo "Hotel concurrency checks passed."
