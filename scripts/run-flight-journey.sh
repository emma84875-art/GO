#!/usr/bin/env bash
# Runs the development flight journey end to end on this machine:
#   - the API (fixture supplier, development journey) on port 3002, against the database booking_api_test
#   - the search service (fixture supplier) on port 3001
#   - a development web build served on port 4173
#   - the Playwright browser journeys: flights (scripts/browser-flight-journey.mjs) and hotels
#     (scripts/browser-hotel-journey.mjs), desktop and phone-sized
#
# Requires the PostgreSQL test cluster (PGHOST, PGPORT, PGUSER set as for scripts/test-db.sh) and the database
# booking_api_test, which scripts/test-db.sh builds. Nothing here is deployable: the development journey and the
# fixture supplier are refused by the production configuration.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_DB="${API_DB:-booking_api_test}"
WEB_PORT=4173
API_PORT=3002
SEARCH_PORT=3001
ORIGIN="http://localhost:${WEB_PORT}"
LOG_DIR="${ROOT}/.journey-logs"
mkdir -p "${LOG_DIR}"
PIDS=()

cleanup() {
  for pid in "${PIDS[@]:-}"; do kill "${pid}" 2>/dev/null || true; done
}
trap cleanup EXIT

case "${API_DB}" in
  *test*) ;;
  *) echo "run-flight-journey: refusing database name without 'test': ${API_DB}" >&2; exit 1 ;;
esac

wait_for() {
  local url="$1" name="$2"
  for _ in $(seq 1 60); do
    if curl -fsS "${url}" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "run-flight-journey: ${name} did not start at ${url}" >&2
  exit 1
}

# Per-run secrets: generated here, never written to a file or printed.
JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
FIELD_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")"

# The full airport catalogue. The importer checks the file's SHA-256 against the pinned production checksum, validates
# every row and publishes in one transaction. A failed import stops the run before any service starts.
AIRPORTS_CSV="${AIRPORTS_CSV:-/mnt/user-data/attachments/19cb407e-d382-5353-804d-5930a0c13fa5/2d373f05-airports.csv}"
if [[ ! -r "${AIRPORTS_CSV}" ]]; then
  echo "run-flight-journey: the airport file is not readable at ${AIRPORTS_CSV}. Set AIRPORTS_CSV." >&2
  exit 1
fi
echo "run-flight-journey: publishing the airport catalogue into ${API_DB}"
PGDATABASE="${API_DB}" node --experimental-strip-types --disable-warning=ExperimentalWarning "${ROOT}/scripts/import-airports.mjs" --csv "${AIRPORTS_CSV}"

echo "run-flight-journey: starting search service on ${SEARCH_PORT}"
env GO_ENVIRONMENT=development PORT="${SEARCH_PORT}" SEARCH_SUPPLIER=fixture \
  SEARCH_ALLOWED_ORIGINS="${ORIGIN}" SEARCH_ALLOW_LOCAL_ORIGINS=true SEARCH_HTTPS=false \
  node --experimental-strip-types --disable-warning=ExperimentalWarning "${ROOT}/apps/search/src/main.ts" \
  >"${LOG_DIR}/search.log" 2>&1 &
PIDS+=($!)

echo "run-flight-journey: starting API on ${API_PORT} (development journey, fixture supplier, ${API_DB})"
env GO_ENVIRONMENT=development PORT="${API_PORT}" PGDATABASE="${API_DB}" \
  API_ALLOWED_ORIGINS="${ORIGIN}" API_ALLOW_LOCAL_ORIGINS=true API_HTTPS=false \
  API_JWT_SECRET="${JWT_SECRET}" API_JWT_ISSUER="https://go-dev.invalid/auth/v1" \
  GO_FIELD_KEY="${FIELD_KEY}" GO_FIELD_KEY_ID=k1 FLIGHT_SUPPLIER=fixture HOTEL_CATALOGUE=fixture CAR_RENTAL_CATALOGUE=fixture GO_DEV_JOURNEY=true API_RATE_LIMIT=1000 \
  node --experimental-strip-types --disable-warning=ExperimentalWarning "${ROOT}/apps/api/src/main.ts" \
  >"${LOG_DIR}/api.log" 2>&1 &
PIDS+=($!)

wait_for "http://localhost:${SEARCH_PORT}/health" "search service"
wait_for "http://localhost:${API_PORT}/health" "API"

echo "run-flight-journey: building development web app"
GO_WEB_BUILD=development GO_API_BASE_URL="http://localhost:${API_PORT}" \
  GO_FLIGHT_SEARCH_ENDPOINT="http://localhost:${SEARCH_PORT}/api/flights/search" \
  node "${ROOT}/scripts/build-web.mjs"

python3 -m http.server "${WEB_PORT}" --directory "${ROOT}/apps/web/dist" >"${LOG_DIR}/web.log" 2>&1 &
PIDS+=($!)
wait_for "${ORIGIN}/index.html" "web app"

GO_WEB_URL="${ORIGIN}" GO_API_URL="http://localhost:${API_PORT}" \
  node "${ROOT}/scripts/browser-flight-journey.mjs"

GO_WEB_URL="${ORIGIN}" GO_API_URL="http://localhost:${API_PORT}" \
  node "${ROOT}/scripts/browser-airport-journey.mjs"

GO_WEB_URL="${ORIGIN}" GO_API_URL="http://localhost:${API_PORT}" \
  node "${ROOT}/scripts/browser-hotel-journey.mjs"

GO_WEB_URL="${ORIGIN}" GO_API_URL="http://localhost:${API_PORT}" \
  node "${ROOT}/scripts/browser-car-rental-journey.mjs"
