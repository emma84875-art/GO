// Integration checks for durable fulfilment (Phase 19.3, docs/27) against a real PostgreSQL database with every migration
// applied. scripts/test-db.sh sets LEDGER_INTEGRATION=1 and PGDATABASE. Without them the suite is skipped.
//
// What these prove, and what they do not:
//   - The database holds booking status, order id, coverage and hold expiry, and it refuses illegal changes.
//   - A fresh Application (no state carried over) resumes an interrupted order from the database and the ledger.
//   - Ticket numbers cannot be written to a booking.
//   - No live supplier or payment provider is called. The supplier and the payment provider are fixtures.
// A "restart" here is a new Application instance with nothing carried over from the old one. Only the database, the
// ledger and the fixture supplier (which stands in for the airline) survive. Separate OS processes are covered by the
// ledger restart tests in packages/operations.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { startApplication, type Application } from '../../app/src/application.ts';
import { AMOUNT_MINOR, CURRENCY, HOLD_EXPIRY, NOW, PAY, createQuotedBooking } from '../../app/test/fixtures/app-fixture.ts';
import { LedgerDatabaseError, psqlExecutor, type SqlExecutor } from '../../operations/src/sql-executor.ts';
import { FixtureOrderSupplier } from '../src/fixture-orders.ts';
import { placeOrder, type FulfilmentDeps } from '../src/orchestrator.ts';
import type { Actor } from '../../auth/src/actor.ts';
import type { HoldPassenger } from '../../flights/src/supplier.ts';
import { FixturePaymentProvider } from '../../payments/src/adapters/fixture.ts';
import { PaymentRefusedError, PostgresPaymentAuthority } from '../../payments/src/authority.ts';

const enabled = process.env.LEDGER_INTEGRATION === '1' && Boolean(process.env.PGDATABASE);
const skip = enabled ? false : 'set LEDGER_INTEGRATION=1 and PGDATABASE (scripts/test-db.sh does this)';
const FUL: Actor = { kind: 'system', service: 'fulfilment' };
const SECRET = 'fixture-secret';
const PASSENGERS: HoldPassenger[] = [{ type: 'adult', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-14', nationality: 'NG' }];
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// A quoted booking, with terms set and an authorised payment, as the quote and payment paths leave it.
async function authorisedBooking(sql: SqlExecutor, provider: FixturePaymentProvider, supplier: FixtureOrderSupplier, app: Application) {
  const { bookingId, ownerId } = await createQuotedBooking(sql);
  const [offer] = await supplier.search({
    origin: 'LOS', destination: 'LHR', departureDate: '2026-12-01', passengers: 1, cabin: 'economy', displayCurrency: 'NGN',
  });
  const started = await app.startPayment(PAY, {
    bookingId, ownerUserId: ownerId, amountMinor: AMOUNT_MINOR, currency: CURRENCY, customerEmail: 'ada@example.com', holdExpiresAtUtc: HOLD_EXPIRY,
  }, NOW);
  if (started.status !== 'started') throw new Error(`payment did not start: ${started.status}`);
  provider.setState(started.providerReference, 'authorised', { amountMinor: AMOUNT_MINOR, currency: CURRENCY });
  const applied = await app.authority.applyProviderEvent({
    provider: provider.name, eventId: `evt-${bookingId}-authorised`, eventType: 'authorised', providerReference: started.providerReference,
    providerState: 'authorised', amountMinor: AMOUNT_MINOR, currency: CURRENCY, occurredAtUtc: NOW,
    verification: 'provider_lookup', payloadSha256: sha(`authorised-${bookingId}`),
  });
  assert.equal(applied, 'applied');
  await app.bookings.setTerms(bookingId, offer, HOLD_EXPIRY, supplier.name);
  await app.bookings.transition(bookingId, 'authorised', 'payment_authorised', null, NOW);
  return { bookingId, ownerId, offer, paymentId: started.paymentId };
}

function newApp(provider: FixturePaymentProvider) {
  return startApplication({ sql: psqlExecutor(), provider, productionEnabled: false });
}

describe('durable fulfilment (integration)', { skip }, () => {
  test('the order is placed and recorded in the database as coverage only, with no ticket number stored', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    const deps: FulfilmentDeps = app.fulfilmentDeps(supplier);

    const rec = await placeOrder(deps, FUL, bookingId, PASSENGERS, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal(supplier.orderCount(), 1);

    const row = await app.bookings.load(bookingId);
    assert.equal(row?.status, 'tickets_issued');
    assert.ok(row?.orderId, 'the supplier order id is recorded in the database');
    assert.equal(Date.parse(row?.holdExpiresAtUtc ?? ''), Date.parse(HOLD_EXPIRY), 'the hold expiry is stored in the database');

    const raw = (await sql(`select supplier_ticket_coverage::text from public.bookings where id = '${bookingId}';`)).trim();
    assert.deepEqual(JSON.parse(raw), [{ passengerIndex: 0, issued: true }]);
    assert.equal(raw.includes('FX-'), false, 'no ticket number is stored');
  });

  test('a new application instance resumes an order whose record was lost, and does not create a second order', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);

    // The order is created at the supplier and the ledger records it, but the process stops before the database does.
    const realRecord = app.bookings.recordOrder.bind(app.bookings);
    app.bookings.recordOrder = async () => { throw new Error('the process stopped before the database was written'); };
    await assert.rejects(placeOrder(app.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW), /stopped/);
    assert.equal((await app.bookings.load(bookingId))?.orderId ?? null, null, 'the database does not hold the order yet');
    assert.equal(supplier.orderCount(), 1);

    // A new instance with nothing carried over.
    const restarted = await newApp(provider);
    restarted.bookings.recordOrder = realRecord;
    const rec = await placeOrder(restarted.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal(supplier.orderCount(), 1, 'no second order');
    assert.equal(supplier.calls.filter((c) => c === 'create').length, 1);
  });

  test('the database refuses a status change that the transition rules do not allow', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    await assert.rejects(app.bookings.transition(bookingId, 'confirmed', 'skip_everything', null, NOW), LedgerDatabaseError);
    assert.equal((await app.bookings.load(bookingId))?.status, 'authorised');
  });

  test('the database refuses to mark a booking verified before every ticket is verified', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    await placeOrder(app.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    await assert.rejects(app.bookings.transition(bookingId, 'verified', 'tickets_verified', null, NOW), LedgerDatabaseError);
    assert.equal((await app.bookings.load(bookingId))?.status, 'tickets_issued');
  });

  test('the database refuses a capture request before verification, and only that is reported as a refusal', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { paymentId } = await authorisedBooking(sql, provider, supplier, app);
    await assert.rejects(app.authority.requestCapture(paymentId, 'test-before-verification'), PaymentRefusedError);
    assert.equal((await app.authority.load(paymentId))?.status, 'authorised');
  });

  test('an ambiguous database failure during a capture request is not reported as a refusal (D2)', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { paymentId } = await authorisedBooking(sql, provider, supplier, app);
    // A connection to a database that does not exist fails without the refusal SQLSTATE (23514). That must not be
    // treated as "nothing was sent": the caller has to reconcile, so the error must not be a PaymentRefusedError.
    const broken = new PostgresPaymentAuthority(psqlExecutor({ ...process.env, PGDATABASE: 'no_such_database_for_fulfilment_test' }));
    await assert.rejects(broken.requestCapture(paymentId, 'test-ambiguous'), (error: unknown) => {
      assert.ok(error instanceof LedgerDatabaseError, 'an ambiguous failure is a database error');
      assert.equal(error instanceof PaymentRefusedError, false);
      return true;
    });
    assert.equal((await app.authority.load(paymentId))?.status, 'authorised');
  });

  test('a release recorded on the payment before a crash is recovered from the database by a new instance, with no provider call and no order (D4)', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId, paymentId } = await authorisedBooking(sql, provider, supplier, app);
    const payment = await app.authority.load(paymentId);
    assert.ok(payment);
    // The provider released the authorisation and GO recorded it on the payment. The process died before the booking moved.
    await provider.release!(payment.providerReference, `${payment.reference}:release:1`);
    const applied = await app.authority.applyProviderEvent({
      provider: provider.name, eventId: `release:${paymentId}:crash-window`, eventType: 'release_confirmed',
      providerReference: payment.providerReference, providerState: 'released', amountMinor: null, currency: null,
      occurredAtUtc: NOW, verification: 'provider_lookup', payloadSha256: sha(`released-${paymentId}`),
    });
    assert.ok(applied === 'applied' || applied === 'no_change');
    assert.equal((await app.bookings.load(bookingId))?.status, 'authorised', 'the crash left the booking authorised');

    // A new application instance, with nothing carried over, recovers the booking.
    const restarted = await newApp(provider);
    let orders = 0;
    const createOrder = supplier.createOrder!.bind(supplier);
    supplier.createOrder = async (...args: Parameters<typeof createOrder>) => { orders += 1; return createOrder(...args); };
    const record = await placeOrder(restarted.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    const debugPayment = await restarted.authority.load(paymentId);
    assert.ok(record.status === 'failed' || record.status === 'expired', `recovered to ${record.status}: ${record.blockedReason} / payment ${debugPayment?.status}`);
    assert.equal((await restarted.bookings.load(bookingId))?.status, record.status);
    assert.equal(orders, 0, 'nothing is ordered on a released authorisation');
    assert.equal((await restarted.authority.load(paymentId))?.status, 'released');
  });

  test('ticket numbers are refused in coverage by the database', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    await placeOrder(app.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    const leaky = [{ passengerIndex: 0, issued: true, ticketNumber: 'FX-000123' }] as unknown as Parameters<typeof app.bookings.setCoverage>[1];
    await assert.rejects(app.bookings.setCoverage(bookingId, leaky), LedgerDatabaseError);
    const raw = (await sql(`select supplier_ticket_coverage::text from public.bookings where id = '${bookingId}';`)).trim();
    assert.equal(raw.includes('FX-000123'), false);
  });

  test('coverage accepts only {passengerIndex: non-negative integer, issued: true}; the exact bypasses are refused (D3)', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    await placeOrder(app.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    const refused: Array<[string, unknown]> = [
      ['passengerIndex as a ticket-like string', [{ passengerIndex: 'FX-000123', issued: true }]],
      ['issued as a ticket-like string', [{ passengerIndex: 0, issued: 'FX-000123' }]],
      ['issued as the string "true"', [{ passengerIndex: 0, issued: 'true' }]],
      ['passengerIndex as a numeric string', [{ passengerIndex: '0', issued: true }]],
      ['a negative passengerIndex', [{ passengerIndex: -1, issued: true }]],
      ['a fractional passengerIndex', [{ passengerIndex: 1.5, issued: true }]],
      ['issued false', [{ passengerIndex: 0, issued: false }]],
      ['issued missing', [{ passengerIndex: 0 }]],
      ['passengerIndex missing', [{ issued: true }]],
      ['an object as passengerIndex', [{ passengerIndex: { n: 0 }, issued: true }]],
      ['an array as issued', [{ passengerIndex: 0, issued: [true] }]],
      ['null entry', [null]],
      ['a nested array entry', [[{ passengerIndex: 0, issued: true }]]],
      ['an extra key', [{ passengerIndex: 0, issued: true, ticketNumber: 'x' }]],
      ['a scalar in place of the array', { passengerIndex: 0, issued: true }],
    ];
    for (const [label, coverage] of refused) {
      await assert.rejects(
        app.bookings.setCoverage(bookingId, coverage as Parameters<typeof app.bookings.setCoverage>[1]),
        LedgerDatabaseError,
        label,
      );
    }
    const raw = (await sql(`select supplier_ticket_coverage::text from public.bookings where id = '${bookingId}';`)).trim();
    assert.equal(raw.includes('FX-000123'), false);
    assert.equal(raw.includes('"true"'), false);
    // Valid shapes are still accepted: an empty list, and one issued passenger.
    await app.bookings.setCoverage(bookingId, []);
    await app.bookings.setCoverage(bookingId, [{ passengerIndex: 0, issued: true }]);
  });

  test('the status history is append-only and records every move in order', async () => {
    const sql = psqlExecutor();
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    const { bookingId } = await authorisedBooking(sql, provider, supplier, app);
    await placeOrder(app.fulfilmentDeps(supplier), FUL, bookingId, PASSENGERS, NOW);
    const steps = (await app.bookings.history(bookingId)).map((h) => h.to);
    // The fixture quotes the booking with a direct update, which is setup and not a transition, so no history row exists for it.
    assert.deepEqual(steps, ['authorised', 'partner_ordered', 'tickets_issued']);
    await assert.rejects(
      sql(`update public.booking_status_history set event = 'rewritten' where booking_id = '${bookingId}';`),
      LedgerDatabaseError,
    );
    await assert.rejects(sql(`delete from public.booking_status_history where booking_id = '${bookingId}';`), LedgerDatabaseError);
    assert.equal((await app.bookings.history(bookingId)).length, 3);
  });

  test('a booking that is not in the database cannot be fulfilled', async () => {
    const provider = new FixturePaymentProvider(SECRET);
    const app = await newApp(provider);
    const supplier = new FixtureOrderSupplier({});
    await assert.rejects(placeOrder(app.fulfilmentDeps(supplier), FUL, randomUUID(), PASSENGERS, NOW), RangeError);
    assert.equal(supplier.orderCount(), 0);
  });
});
