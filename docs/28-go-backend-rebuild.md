# GO multi-product backend: rebuild plan and milestone record

Status: rebuild in progress on the local branch `recovery/go-backend-rebuild`. Not pushed, not merged, not deployed.
Baseline: `origin/brand/recolour-and-counsel-shortlist` at 377852c. Main at e96cf07 is an ancestor and was not changed.

## 1. Why this is a rebuild

The Backend Completion Milestone work (apps/api, product packages for cars, hotels, holidays and cruises, the 20261214 and
20261215 product migrations, and docs 32 to 34) was uncommitted in a container that was replaced. None of it survives in
the repository or in any stash, reflog, bundle or worktree. The surviving branch contains the flight search, booking,
payment, fulfilment and operation-ledger work (docs 11 to 27) and no product domain code.

This document rebuilds from the surviving code, the briefs and the recorded decisions. Earlier transcript fragments were
read as reference only. No historical test result is claimed as reproduced.

## 2. Baseline established before any rebuild work

| Check | Result |
|---|---|
| `npm run test:unit` on 377852c | 1046 of 1048 passing. Both failures were in `apps/search/test/cors-regression.test.ts`, which sent a hard-coded departure date (2026-12-01) that is now in the past. |
| Test fix (commit ce48980) | The departure date is computed 30 days ahead. Assertions are unchanged. The file passes 7 of 7. |
| `scripts/test-db.sh` | Passes, 11 of 11 fulfilment checks, against a local PostgreSQL 16.15 cluster run as the unprivileged `claude` user (PostgreSQL refuses to run as root). The cluster is disposable and lives in `/home/claude/.pgtest-go`, outside the repository. |

## 3. Plan and milestone boundaries

Flights remain first. Each product gets its own domain rules and lifecycle. Shared infrastructure is reused without
flight-specific assumptions. No frontend work starts until the backend meets the acceptance criteria in section 5.

| # | Milestone | Scope | Status |
|---|---|---|---|
| 1 | Shared foundation and database contracts | Product-type registry, 15-minute application holds with database-authoritative clock, durable concurrency-safe expiry, offer-snapshot envelope validation that refuses fake supplier, payment, ticket and confirmation claims | Complete (section 4) |
| 2 | Flights backend completion and development journey | Flight quotes and bookings on the shared 15-minute hold, ownership and idempotency, customer cancellation of unpaid held bookings, the customer journey in the GO web app. | Complete (section 7) |
| 3 | Hotels | Own domain model, offers, snapshot rules, lifecycle and cancellation. Uses only the shared foundation. | Not started |
| 4 | Car rentals | Own model. Distinct main-driver and additional-driver roles, with licence-issued dates persisted. | Not started |
| 5 | Holiday packages | Own model and composition rules. Reuses hold and snapshot contracts; does not depend on flight code. | Not started |
| 6 | Cruises | Own model. Sailing and cabin rules. Reuses shared contracts only. | Not started |
| 7 | Product-specific API contracts and one backend checklist | Written from the completed milestones, not ahead of them | Not started |

Each milestone ends with a local checkpoint commit on `recovery/go-backend-rebuild` that records scope, changed files, test
results and limitations.

## 4. Milestone 1: what was built and tested

### Scope

- `packages/products`: the five product types and their milestone mapping; the 15-minute hold rule (mirroring the
  database) and the conversion check; the offer-snapshot envelope validator.
- `supabase/migrations/20261215000000_application_holds.sql`: `application_holds` table. The database sets `created_at`,
  `expires_at` and status from its own clock, so a caller cannot extend or backdate a hold. A check constraint enforces
  exactly 15 minutes. Closed holds are immutable and holds cannot be deleted. Customer roles have no direct access.
- `app_hold_expire_due(p_limit)`: claims due active holds with `FOR UPDATE SKIP LOCKED`, so concurrent workers never
  process the same hold twice and never wait on each other. Idempotent. Service role only.
- `app_hold_close(hold, outcome)`: converts or releases an active hold. It refuses an expired hold even if the expiry
  worker has not run yet, because the database clock decides.
- Rollback `supabase/rollbacks/20261215000000_application_holds.down.sql`, which refuses while any hold exists.

### Decisions applied

- Holds are GO's own reservation record. No supplier is called and no supplier inventory is claimed.
- The expiry worker is a function. No scheduler is deployed. Running it on a schedule is an operational step that
  remains open.
- Offer snapshots refuse `supplierOrderId`, `pnr`, `bookingReference`, ticket fields, `capturedMinor`,
  `paymentCaptured`, `supplierConfirmed`, `confirmed` and `inventoryConfirmed` at any depth. A fixture flag is mandatory.
- Every product currently reports `product_rules_not_implemented`. No product's snapshot is accepted as usable before its
  milestone adds its rules.
- Security-definer functions pin `search_path = public, pg_temp`, as the existing N1 check requires.

### Files changed

- `packages/products/src/product-types.ts` (new)
- `packages/products/src/holds.ts` (new)
- `packages/products/src/offer-snapshot.ts` (new)
- `packages/products/test/products.test.ts` (new, 14 tests)
- `supabase/migrations/20261215000000_application_holds.sql` (new)
- `supabase/rollbacks/20261215000000_application_holds.down.sql` (new)
- `supabase/tests/application_holds.sql` (new, 10 checks)
- `scripts/test-hold-expiry-concurrency.sh` (new; 12 workers, 20 due holds, 5 live holds)
- `scripts/test-db.sh` (runs the holds check, the holds rollback round trip, and the concurrency check)
- `package.json` (`test:unit` includes the products test)

### Test results (this milestone's gate)

| Gate | Result |
|---|---|
| `npm run test:unit` | 1062 of 1062 passing (baseline after fix: 1048; +14 products tests) |
| `scripts/test-db.sh` | Passes. Includes the holds SQL check, the holds rollback round trip, the existing ledger and fulfilment checks, the concurrent begin and completion checks, and the new concurrent hold-expiry check (12 workers expired 20 due holds exactly once; 5 live holds untouched) |
| `npm run build:web` | Passes |

The `NOTICE` lines in the database log are pre-existing migration messages about objects that did not exist yet. They are
not failures.

## 5. Acceptance criteria for the backend (applies to every milestone)

1. Every product's state, holds, snapshots and transitions are in PostgreSQL. No second copy in memory.
2. Holds expire after 15 minutes on the database clock. Expiry is durable and safe under concurrent workers.
3. No code path creates supplier inventory, captures payment, confirms a booking, or stores a PNR or ticket number.
   The fixtures are labelled and never presented as real inventory.
4. `order_unknown` stays unresolved until an authoritative supplier read verifies the order. An unverified supplier order
   ID is never adopted.
5. Customer identity comes from the verified session. No browser-supplied customer ID is trusted.
6. Each product passes its own unit, database and API tests. No suite is weakened to pass.

## 6. Remaining limitations after Milestone 1

- Milestones 3 to 7 are not started. Milestone 2 is described in section 7.
- The expiry worker is not scheduled or deployed.
- The customer-identity model in docs/20 and the order-unknown reconciliation design in the 2f3c2ce0 brief are not yet
  implemented in this rebuild.
- No production credentials, supplier connections or payment capture exist, by design.

## 7. Milestone 2: flights, development journey

### Status

The development flight journey works end to end through the GO web app, the API, the shared hold and the database,
including customer cancellation of an unpaid held booking. Every gate below passes. Milestone 3 has not started.

### What a customer can do (development build only)

Web routes (hash router, `apps/web/src/js/`):
- `#/search`: one-way, return and multi-city search with validation, results, filters and the fixture label.
- `#/flights/passengers`: traveller names and dates of birth, one set per traveller in the search.
- `#/flights/review`: sign-in prompt, then a 15-minute price hold with the price breakdown, the taxes marked as not
  confirmed by the airline, and a Create booking step.
- `#/trips` and `#/trip?id=`: the customer's bookings with their status, the three facts GO holds (airline
  confirmation not confirmed, no payment, no tickets), the itinerary and the travellers. A held booking can be
  cancelled from its trip page in two steps: "Cancel this price hold", then "Confirm cancellation".

API routes (`apps/api/src/app.ts`):
- `GET /health`
- `POST /api/dev/session` (development journey only; 404 otherwise)
- `POST /api/flights/quotes` (bearer, `Idempotency-Key`): prices the fare from the search and places the 15-minute hold
- `GET /api/flights/quote?id=` (bearer)
- `POST /api/flights/bookings` (bearer, `Idempotency-Key`): creates the booking in the `quoted` state
- `POST /api/flights/bookings/cancel` (bearer, body `bookingId`): cancels an unpaid held booking. Repeating it changes
  nothing. A booking that has moved past `quoted` (for example one whose hold has expired) is refused with 409
  `not_cancellable`. Another customer's booking is reported as not found.
- `GET /api/trips` and `GET /api/trip?id=` (bearer): names are returned only on the single-trip route

Database: `supabase/migrations/20261216000000_flight_bookings.sql` with its rollback, and
`supabase/tests/flight_bookings.sql`. Cancellation is `supabase/migrations/20261217000000_flight_booking_cancel.sql`
with its rollback and `supabase/tests/flight_booking_cancel.sql`. The quoted to cancelled edge is part of the shared
lifecycle table in `packages/core/src/booking-lifecycle.ts`, and the lifecycle migration is generated from it. Quotes, passengers and idempotency records are append-only. Ownership is enforced
in the database functions; a booking owned by another customer is reported as not found.

### Test results (this session)

| Command | Result |
|---|---|
| `npm run test:unit` | 1107 of 1107 pass |
| `npm run test:db` (`scripts/test-db.sh`) | Exit 0: concurrency 4 of 4, ledger 12 of 12, application 10 of 10, fulfilment 11 of 11, API integration 15 of 15 (including ownership and cancellation), flight and cancellation suites, lifecycle table (56 pairs), hold concurrency, rollback round trips |
| `npm run build:web` | Production build passes. No API or search origin, development journey off |
| `npm run test:journey` (`scripts/run-flight-journey.sh`) | All checks pass, desktop (1280 by 900) and phone (390 by 844): search, results, travellers, review, booking, trip, trips, cancellation. No horizontal scrolling, no page or console errors. The booking id on the page is the id the API returned. |

`npm run test:journey` is not part of `npm test`. It starts the search service (fixture), the API (development journey,
fixture supplier, database `booking_api_test` built by `test-db.sh`), a development web build, and a local static
server on port 4173. Run it after `npm run test:db`.

### Defects found by the browser test and fixed

- The psql adapter (`packages/operations/src/sql-executor.ts`) crashed the process with an unhandled EPIPE when psql
  exited before reading its input, such as when the database refuses the connection. The failure is now reported by
  the close handler, as the adapter intended. The app integration test "fails closed when the database cannot be
  reached" caught it.
- The shared CORS policy did not allow the `Idempotency-Key` header, so every quote was refused at the preflight.
  Added to the allow-list in `packages/http/src/cors.ts`. The HTTP test that pins the header list was updated to match.
- Results were labelled from the browser's own configuration ("sandbox") rather than from the search service's answer.
  The label now comes from the search service, so a fixture is never shown as a sandbox or live fare.

### Files changed in this milestone

- Database: `supabase/migrations/20261216000000_flight_bookings.sql`, `supabase/rollbacks/20261216000000_flight_bookings.down.sql`,
  `supabase/tests/flight_bookings.sql`
- Cancellation: `supabase/migrations/20261217000000_flight_booking_cancel.sql`,
  `supabase/rollbacks/20261217000000_flight_booking_cancel.down.sql`, `supabase/tests/flight_booking_cancel.sql`,
  `supabase/tests/booking_lifecycle.sql` (pair count 56), `supabase/migrations/20261126000000_booking_lifecycle.sql`
  (regenerated), `packages/core/src/booking-lifecycle.ts` and its test, `apps/api/src/flight-store.ts` (cancel),
  `apps/api/src/app.ts` (cancel route), `apps/web/src/js/booking-views.js` (cancel control), `api-client.js`,
  `scripts/browser-flight-journey.mjs` (cancel step), `packages/operations/src/sql-executor.ts` (EPIPE)
- Shared packages: `packages/products/src/flight-rules.ts`, `packages/products/src/offer-snapshot.ts`,
  `packages/flights/src/quote.ts`, `packages/http/src/server.ts` (idempotency key in the route context),
  `packages/http/src/cors.ts` and its test (header only)
- API: `apps/api/src/` (config, sql, flight-store, auth, dev-session, app, main, expire-worker) and tests
  `apps/api/test/api.unit.test.ts`, `apps/api/test/api.integration.test.ts`
- Search service: `apps/search/src/config.ts`, `apps/search/src/app.ts` (fixture supplier, development only)
- Web: `apps/web/src/config.js`, `apps/web/src/index.html` (API origin placeholder), `apps/web/src/styles.css`,
  `apps/web/src/js/booking-views.js`, `api-client.js`, `journey-state.js`, `routes.js`, `flight-client.js`,
  `flight-views.js`, `app.js`, `apps/web/test/booking.test.js`
- Build and scripts: `scripts/build-web.mjs` (development build mode, API origin, production refusal),
  `scripts/browser-flight-journey.mjs`, `scripts/run-flight-journey.sh`, `scripts/test-db.sh`, `package.json`, `.gitignore`

### Limitations and what is not production

- Development only. Quotes are priced from the development fixture. No supplier hold is placed, no live inventory is used,
  and the Duffel sandbox is not used for booking. The API refuses live inventory (`live_inventory_not_enabled`).
- No payment, no airline confirmation, no PNR, no ticket numbers, by design. Every trip says so.
- Cancellation covers only unpaid, held bookings (`quoted`). Once a booking has moved past that state, cancellation
  belongs to the lifecycle's cancellation states, which the flight journey does not reach.
- Expiry is checked on read, so a lapsed hold shows as expired. The expiry worker is not scheduled. A lapsed but
  unswept booking can still be cancelled, and the hold stays for the sweep.
- Passenger details are sealed with a field key from the environment (`GO_FIELD_KEY`). Key management is not production grade.
- The development sign-in exists only in a development build and only when the API has `GO_DEV_JOURNEY=true`, which
  the production configuration refuses. Staff sign-in and MFA are not connected to the API.
- The web session and the in-progress selection are held in memory, so a reload starts the journey again.
- Infant fares are not verified with a supplier, as in the search pages.
- The browser test needs local services and the database built by `test-db.sh`. It is not run in CI from this sandbox.
- The API uses a temporary `psql` adapter for database access (`packages/operations/src/sql-executor.ts`), not a pooled driver.

