# Phase 19.3: durable booking recovery and failure handling

Status: implemented on branch `brand/recolour-and-counsel-shortlist`, uncommitted, for owner review. Builds on Phase 19.2
(docs/26). Phase 19.0 to 19.2 decisions are not reopened. Nothing here calls a live supplier or payment provider, takes
money, issues a ticket, or stores passenger or ticket data.

## 1. What this phase protects

- A booking's status, supplier order id, booking reference, ticket coverage and hold expiry live in PostgreSQL only. A
  restart loses nothing, and no process keeps a second copy.
- An external write (supplier order, supplier cancel, capture request, release, refund) is recorded in the operation
  ledger before it is sent. An interrupted write becomes `unknown` and is never sent again automatically.
- An order the supplier created but the database did not record is recovered from the supplier by its id. No second
  order is created.
- Capture, refund and cancellation each resume from the database after a failure, and each records what the provider
  shows, not what the application expected.

## 2. Decisions taken in this phase

| # | Decision | Why |
|---|----------|-----|
| D1 | The database is the only record of booking state. `FulfilmentStore` (in memory) is retired from production code. | The owner's requirement: PostgreSQL remains the durable source of truth, with no second source. |
| D2 | Ticket numbers are never written to the database. The booking stores ticket **coverage** only: `[{passengerIndex, issued:true}]`. A check function refuses any ticket field. | Phase 14 requires ciphertext at rest, and the key management for it is not built (docs/26, section 9). A first draft stored supplier documents with plaintext numbers; review caught it and it was replaced. |
| D3 | `FulfilmentRecord` is a view built per call. Its `documents` appear only when the supplier was read in that call. Passengers come from the caller and are not stored. | Keeps the notification, portal and support modules unchanged while not persisting personal or ticket data. |
| D4 | `blockedReason` is the reason a request was refused in that call. It is not stored. Staff reasons for a locked booking come from a fixed internal text per status. | A refusal changes nothing, so it need not be persisted. The stored status reason is an event name. |
| D5 | Operation keys depend only on the booking or payment: `booking:<id>:supplier_order:1`, `<payment reference>:capture:1`, `<payment reference>:release:1`, `<payment reference>:refund:<captured minor>`. | A retry or a restarted process derives the same key, so the ledger can refuse a repeat. |
| D6 | The owner's production gate covers placement, cancellation, capture and refund. Release is not gated: it frees a customer's authorisation and moves no money out. | Production money movement stays off until the owner approves it. |
| D7 | Ticket verification is not built. Capture requests are refused by the database until every ticket is verified. | GO's own verification has no code path yet (docs/24). Without it no booking reaches `verified`, `captured` or `confirmed` in production. |

## 3. What is implemented

Database (`supabase/migrations/20261201000000_fulfilment_authority.sql`, rollback and checks alongside):

- `bookings`: `hold_expires_at`, `supplier_booking_reference`, `supplier_ticket_coverage` (guarded by `ticket_coverage_is_safe`).
- Write-once guards on the supplier order id, booking reference, offer and hold expiry.
- `booking_status_history`: append-only, with update, delete and truncate refused.
- Functions, all service-role only: `app_booking_load`, `app_booking_set_terms`, `app_booking_transition` (the 19.1
  transition rules), `app_booking_record_order`, `app_booking_set_coverage`, `app_booking_history`.
- Refund: `app_payment_request_refund` (captured to refund_pending, for a cancelled booking only) and
  `app_payment_confirm_refund` (refunded, only after a provider lookup that matches the amount and currency).
- The payment guard accepts the refund request as one new authority.

Application:

- `packages/fulfilment/src/booking-authority.ts`: `BookingAuthority` and `PostgresBookingAuthority`. No booking state is held in memory.
- `packages/payments/src/authority.ts`: `requestCapture`, `requestRefund`, `confirmRefund` added to `PaymentAuthority`.
- `packages/fulfilment/src/orchestrator.ts`: rewritten on the database authorities. Functions: `placeOrder`, `pollTicketing`,
  `captureIfVerified`, `reconcileCapture`, `cancelBooking`. Internal: release, refund, recovery of an unrecorded order.
- `packages/fulfilment/src/record.ts`: the record and history types, moved out of the retired store.
- `packages/app/src/application.ts`: wires the booking authority and `fulfilmentDeps(supplier)`. `REQUIRED_FUNCTIONS` now checks the 19.3 functions too.

## 4. Recovery matrix

| Interruption | What happens on the next call | Evidence |
|--------------|-------------------------------|----------|
| Process stops after the attempt is recorded, before or during the supplier call | Ledger lease lapses; the attempt is `unknown`; the booking goes to `order_unknown`. The restart sends nothing. Whether the airline received the order is not known from GO (see the last row below). | `postgres-ledger.integration` restart test |
| Order created, ledger recorded, database not written | Ledger shows `succeeded`; the order is read back by id and recorded. If the read fails, the order id is adopted from the ledger. No second order. | `fulfilment.test` crash recovery; `fulfilment.integration` restart test |
| Supplier reply lost on order creation | Ledger `unknown`; booking `order_unknown` (locked). Never re-ordered automatically. | `fulfilment.test` supplier timeouts |
| Capture sent, reply lost | Ledger `unknown`; payment stays `capture_requested`; booking stays `verified`. `reconcileCapture` reads the provider; a second capture is never sent. | `fulfilment.test` lost capture reply; `postgres-ledger` capture restart |
| Capture request recorded as in progress, process stopped before the provider call (D1) | The abandoned attempt is lapsed to `unknown` (never taken over), then reconciled from provider status. If the provider still shows the authorisation, the attempt becomes `failed_retryable` (`capture_declined`) and the booking stays `verified`. Nothing is sent by the restart, and no later call sends it again (section 8, item 14). | `postgres-ledger.integration` capture restart, including a later separate process that initiates nothing; `fulfilment.recovery` (memory) |
| Capture request ambiguous, nothing recorded in the payment row (D2) | Only a database refusal with SQLSTATE 23514 is "not sent". Any other database error is ambiguous: the request is reconciled from provider status and never re-sent automatically. | `fulfilment.integration` ambiguous-failure test; `fulfilment.recovery` (memory) |
| Capture refused by the database before verification (D2) | Proven refusal: the ledger attempt is `failed_retryable` (`capture_refused_by_database`), the payment is unchanged and the provider is not called. | `fulfilment.integration` refusal test; `fulfilment.recovery` (memory) |
| Capture confirmed by the provider, booking not yet moved | Next call sees the payment `captured` and moves the booking to `captured`. | `fulfilment.test` verified capture |
| Supplier cancel reply lost | Booking stays `cancellation_pending`; the cancel is not sent again. No reconciliation path exists yet (section 8, item 5). | `fulfilment.test` cancel reply lost |
| Refund sent, reply lost | Booking stays `refund_pending`; the refund is not sent again. No reconciliation path exists yet (section 8, item 6). | `fulfilment.test` unknown refund |
| Payment authorised, supplier cannot order | Release at the provider, and the release is confirmed before the booking moves (D4). If the release reply is lost, the booking stays `authorised` and nothing is ordered until the release is reconciled. | `fulfilment.test` price change and expiry; `fulfilment.recovery` (memory) |
| Release sent, reply lost (D4) | The ledger release is `unknown`. `reconcileRelease` reads the provider. Still authorised: the release is recorded as `failed_retryable` and is **not** sent again; the booking stays `authorised`, locked. Released: the release is recorded and the booking moves to `expired` or `failed`. The booking never moves to `expired` or `failed` while the release is unconfirmed. | `fulfilment.recovery` (memory, D4a to D4c). |
| Provider released and the release recorded on the payment, but the process stopped before the booking moved (crash window) | The next `placeOrder` or `reconcileRelease` finds the booking `authorised` with its payment `released` and moves it to `expired` (hold lapsed) or `failed`, with no provider call and nothing ordered. The payment stays linked to the booking while it is released, so this is found from the database. | `fulfilment.integration` new-instance release test (database); `fulfilment.recovery` crash-window tests (memory) |
| Supplier order created, but the ledger completion was never recorded | **Not recoverable.** The ledger attempt lapses to `unknown` and the booking goes to `order_unknown` (locked). The supplier interface has no lookup by idempotency key, so the system cannot learn the order id. Nothing is ordered again automatically. A person must reconcile with the airline by hand, and no path in GO does that yet (section 8, item 4). | `postgres-ledger.integration` lease test (the order is not sent again; recovery of the order id is not tested because it does not exist) |

## 5. Verification

Run on this branch with the changes above:

- `npm run test:unit`: all pass (see section 9 for the count).
- `sudo -n -u postgres env PGUSER=postgres bash scripts/test-db.sh`: passes. It covers the migration and checks, the RLS and
  lifecycle checks, the ledger concurrency script, the rollback round trip for 19.3, 19.1 and 19.2, and the three
  integration suites (ledger, application, durable fulfilment).
- `npm run build:web`: passes.

Evidence is kept in three separate kinds. Do not read one as the other:

- **Memory doubles** (unit suite): the orchestrator runs against `MemoryBookingAuthority`, `MemoryPaymentAuthority` and
  `MemoryOperationLedger` (`packages/fulfilment/test/fixtures/memory-authorities.ts`, `packages/operations/src/ledger.ts`).
  They apply the same transition tables and write-once rules as the database, but they are not production code. The crash
  scenarios in `packages/fulfilment/test/fulfilment.recovery.test.ts` (S1 to S5, C1 to C4, R1, D4a to D4c) are memory-only.
- **PostgreSQL integration** (`scripts/test-db.sh`, in one process): `packages/fulfilment/test/fulfilment.integration.test.ts`
  and the `postgres-ledger` integration tests, against real functions, triggers and role grants.
- **Separate-process restarts** (`packages/operations/test/fixtures/order-worker.ts`, run by the ledger integration tests):
  each run is a new Node process with no memory carried over. This is the strongest restart evidence, and it is for the
  ledger and the capture and supplier-order paths only. It does not cover release or refund reconciliation.

The database integration suite is the proof that the doubles agree with PostgreSQL for the paths it covers.

Two bugs found by the checks and fixed: a ticket-hash fixture collided with rows committed by earlier checks, and the
rollback round trip took 19.3 down while 19.1 still depended on it. Both were fixed in the check scripts.

## 6. What the database refuses (checked, `fulfilment.integration.test.ts`)

- An illegal booking transition, including skipping to `confirmed`.
- `verified` before every ticket is verified.
- A capture request before verification. Only this refusal (SQLSTATE 23514) is reported as `PaymentRefusedError`, which means
  "nothing was sent". Any other database failure is an ordinary `LedgerDatabaseError`, which means "unknown" (D2).
- Coverage must be exactly `{passengerIndex: non-negative integer, issued: true}` in a JSON array. Refused by the database
  (D3, checked in `fulfilment.integration` and `supabase/tests/fulfilment_authority.sql` section O): a ticket-like string as
  `passengerIndex` (`"FX-000123"`), a ticket-like string as `issued` (`"FX-000123"`), `"true"` as a string, a numeric string,
  negative or fractional indexes, `issued` false or missing, `passengerIndex` missing, objects, arrays, `null`, nested arrays,
  extra keys, and a scalar in place of the array.
- Direct status and price-column updates by `service_role` are refused with `insufficient_privilege`: the role has no UPDATE on
  `bookings` (D5, checked in `supabase/tests/fulfilment_authority.sql` section N). Status moves only through
  `app_booking_transition`, which writes one history row. The table owner (used by the migrations and the trigger checks)
  keeps write access, so the trigger guards are tested as the owner.
- Any update or delete of the status history.

Role grants are verified in the test database, not assumed: `has_table_privilege` and `has_column_privilege` are checked for
`anon`, `authenticated` and `service_role` (section N1 to N3). The rollback of `20261201000000` restores the
`service_role` UPDATE grant on `bookings`.

## 7. Limits of the evidence

- The "restart" in `fulfilment.integration.test.ts` is a new `Application` instance with nothing carried over. The fixture
  supplier is kept, as it stands in for the airline. Separate-process restarts (section 5) cover the supplier order and the
  capture. They do not cover release, refund or cancellation.
- Release recovery, by case:
  - The release was recorded on the payment (`released`) before a crash: recovered automatically by the next `placeOrder` or
    `reconcileRelease`, with no provider call (database-backed and memory).
  - The provider released, but the release was not recorded: the ledger attempt is left `in_progress` and lapses to `unknown`.
    The booking stays `authorised` and locked until someone calls `reconcileRelease`, which reads provider status. No automatic
    caller exists for this, so it waits for that call. Memory doubles only.
  - The provider still holds the authorisation: `failed_retryable`, not sent again. The booking stays locked. Memory doubles only.
- A capture the provider reports as not applied becomes `failed_retryable` and is blocked: `captureIfVerified` will not send it
  again (section 8, item 14). Only a refusal by the database, where nothing reached the provider, is retried.
- The database does not yet run a full capture to `captured` (it needs verified ticket rows). That path is proven by the
  unit suite on doubles and by the database refusing the request.
- The concurrency test with eight callers shares memory booking state, so it proves the ledger's single-send rule, not
  database locking for the whole flow. Database-level booking locking is proven by `FOR UPDATE` in the functions, and by
  the sequential integration checks.
- A quoted booking's history: the fixture quotes by direct update, which writes no history row. The real quote path does not
  exist yet (item 1 below).

## 8. Remaining production blockers

These block live use. Do not describe the system as complete until they are closed.

1. **Booking creation and quote path.** Nothing in the application creates a quoted booking row or writes its terms through
   `app_booking_set_terms`. Tests use `createQuotedBooking`, which is a test fixture. (Carried from 19.2.)
2. **Ticket verification.** No code path sets `tickets_verified_at`. The database refuses `verified` and every capture until
   it exists. No booking reaches `captured` or `confirmed` in production. This is GO's own check of supplier documents, and
   it needs a design decision before it is built.
3. **Ticket numbers and passenger ciphertext.** Ticket numbers are not stored, so the customer and support views show
   tickets only from a live supplier read (`pollTicketing`). Storing them needs the Phase 14 key management and a ciphertext
   migration for `passengers` (docs/26, sections 6 and 9). The existing `passengers` table is still plaintext.
4. **Supplier order reconciliation.** The supplier interface has no lookup by idempotency key. **Supplier orders created before
   the ledger completion is recorded cannot currently be recovered**: GO cannot learn the airline's order id from its own
   records, and nothing in the system can look the order up. An `order_unknown` booking stays locked. No person-facing
   reconciliation path exists in GO for it either, so the documentation does not claim one. Closing this needs an airline
   lookup by idempotency key, or a manual process owned by operations, and a design decision.
5. **Supplier cancel reconciliation.** The same: a `cancellation_pending` booking has no reconciliation path, and it is not
   claimed to have one.
6. **Release and refund reconciliation.** `reconcileCapture` exists. `reconcileRelease` (D4) resolves an unknown release from
   provider status, and it keeps the booking locked while the release is unconfirmed. A release recorded on the payment before
   a crash is recovered automatically (database-backed). A release the provider never confirmed is recovered only when someone
   calls `reconcileRelease`; no automatic caller exists (section 7). There is no equivalent for an unknown refund, so an
   unknown refund stays unknown in the ledger, and no path decides it.
14. **Capture and release retry is blocked.** A capture the provider reported as not taken, and a release reported as not
   applied, are `failed_retryable` and are never sent again. `RETRY_APPROVED_PROVIDERS` in `orchestrator.ts` is empty. A retry
   may be enabled only for a real provider that has both a verified same-key idempotency guarantee and an authoritative status
   lookup, after owner approval. The one refusal that stays retryable is a database refusal, where nothing reached the provider.
   Owner decision needed: approve or keep blocked for each real provider.
7. **Blocked and locked reasons are per call.** A blocked reason returned to a caller is not stored, so staff cannot see it
   later. The stored status reason is the event name. A staff timeline needs a reason column or the history read.
8. **Passenger data for orders.** Passengers are supplied per call and not stored. Any caller that places an order later
   must hold the passengers in some other protected store. None exists yet.
9. **Local executor.** `psql` is still the database driver (docs/26, item 4). Replace it with a maintained driver after owner
   approval. The application depends only on the `SqlExecutor` type.
10. **Lease lengths.** 300 seconds is a guess. Measure against real supplier and provider response times.
11. **Production gates are not exercised.** The gate tests run against fixtures. Turning production on needs its own review.
12. **Airport dataset.** Still a separate launch blocker (docs/07). Unchanged by this phase.
13. **Payment providers.** Paystack and Flutterwave remain off. The booking payment list is `['fixture']` only.

## 9. Counts and files

- Unit suite (`npm run test:unit`): 1048 tests, 1048 pass, 0 fail, 0 skipped. This includes the memory-double recovery tests
  in `fulfilment.recovery.test.ts`.
- Database suite (`scripts/test-db.sh`): "Database checks passed." SQL checks for every migration, plus integration suites:
  ledger 12 (including separate-process restarts, and a later separate process that initiates no blocked capture),
  application 10, durable fulfilment 11 (including the database release crash-window recovery by a new instance).
- Web build (`npm run build:web`): passes.

Final change round (capture retry block, release crash window):

- `orchestrator.ts`: `RETRY_APPROVED_PROVIDERS` (empty) and `retryPermitted`. `captureIfVerified` refuses to begin a capture
  whose ledger row is `failed_retryable` (except a database refusal). `releasePayment` refuses to begin a release whose
  prior attempt is not succeeded. `placeOrder` refuses any prior release attempt that is not permitted to retry.
  `settleReleasedHold` recovers a booking still `authorised` whose payment is `released`, with no provider call.
- `supabase/migrations/20261201000000_fulfilment_authority.sql`: `app_booking_load` keeps a released payment linked to its
  booking. Without this the crash window could not be found from the database, and the memory double (which keeps the link)
  would have hidden the gap.
- Tests changed: `fulfilment.recovery.test.ts` D4b now asserts that a not-applied release is never sent again (it previously
  expected a resend, which this change forbids). New memory tests cover blocked capture retry on one instance and on a new
  instance, refused-by-database retry, and the release crash window. `fulfilment.integration.test.ts` adds the database
  release crash-window test. `postgres-ledger.integration.test.ts` adds a third, separate-process capture run that must
  initiate nothing.

Evidence split for this round:

- Database-backed: the release crash window by a new application instance; the separate-process blocked capture retry;
  the SQL and rollback suites.
- Memory doubles only: the capture block on a new instance (the DB run uses a separate process, not a new `Application`
  over a declined capture); release not-applied blocking; the release unconfirmed-and-never-recorded case; the ledger
  lapse for a release with no reconciler.

Changes in the safety-fix round (D1 to D5):

- D1 `packages/fulfilment/src/orchestrator.ts`: abandoned in-progress captures are lapsed to unknown and reconciled from provider
  status; nothing is resent by the lapse.
- D2 `packages/operations/src/sql-executor.ts` (SQLSTATE in `LedgerDatabaseError.code`) and `packages/payments/src/authority.ts`
  (`PaymentRefusedError` for 23514 only). The sqlstate line match is anchored at the end of the line, because psql prefixes it with
  the file location.
- D3 `supabase/migrations/20261201000000_fulfilment_authority.sql` (`ticket_coverage_is_safe`, written with CASE so no
  operator runs on the wrong JSON type) and `supabase/tests/fulfilment_authority.sql` section O.
- D4 `packages/fulfilment/src/orchestrator.ts` (`releaseThenMove`, `reconcileRelease`): the booking moves to `expired` or
  `failed` only after the release is confirmed.
- D5 `supabase/migrations/20261201000000_fulfilment_authority.sql` (revoke UPDATE on `bookings` from `service_role`) and its
  rollback (re-grant). Checks in `supabase/tests/fulfilment_authority.sql` sections N and O. Existing checks that updated
  `bookings` directly as `service_role` now use the transition function (`supabase/tests/rls_policies.sql` test 10) or run as the
  owner so the trigger is what is tested (`supabase/tests/payment_guards.sql` C9, C10, D1).
- Tests: `packages/fulfilment/test/fulfilment.integration.test.ts` (PaymentRefusedError, ambiguous failure, the D3 bypass list);
  `packages/operations/test/postgres-ledger.integration.test.ts` (the capture restart now asserts the reconciled outcome).
- New files: `supabase/migrations/20261201000000_fulfilment_authority.sql`, its rollback, `supabase/tests/fulfilment_authority.sql`,
  `packages/fulfilment/src/booking-authority.ts`, `packages/fulfilment/src/record.ts`,
  `packages/fulfilment/test/fixtures/` (memory authorities, record builder), `packages/fulfilment/test/fulfilment.integration.test.ts`.
- Retired: `packages/fulfilment/src/store.ts`.

## 10. Not done in this phase

- No commit or push. The owner reviews first.
- Phase 19.4 is not started. No frontend changes.
- No hotels, car rentals, holidays or cruises.
- No live supplier, payment provider, ticket issuance, or passenger or ticket data.
- Paystack and Flutterwave are not enabled.
