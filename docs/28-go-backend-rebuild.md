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
| 2 | Flights backend completion | Existing flight search, reservation, fulfilment and booking code brought under the shared hold, snapshot and ownership rules. Flight-specific snapshot rules added to the registry. | Not started |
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

- Milestones 2 to 7 are not started. Nothing beyond the shared foundation is rebuilt.
- The expiry worker is not scheduled or deployed.
- No API layer (`apps/api`) exists yet. The hold functions are tested at the database level only.
- The customer-identity model in docs/20 and the order-unknown reconciliation design in the 2f3c2ce0 brief are not yet
  implemented in this rebuild.
- The surviving flight code in `packages/flights` predates these rules and has not been reviewed for Milestone 2.
- No production credentials, supplier connections or payment capture exist, by design.
