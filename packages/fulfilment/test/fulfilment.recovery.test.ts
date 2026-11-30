// Crash and lost-reply recovery (Phase 19.3 review, docs/27 section 4).
//
// EVIDENCE LEVEL: MEMORY DOUBLES. The booking, payment and ledger authorities are the in-memory fixtures that apply the
// database's rules, and the supplier and payment provider are development fixtures. These tests prove the orchestrator's
// decision at each persistence boundary. They do not prove the PostgreSQL functions: fulfilment.integration.test.ts does that.
// They do not cross an OS process boundary: fulfilment.process.test.ts does that for the supplier order.
//
// A "crash" here is a thrown error at a boundary, or a call that never returns. The state the test then reads is what the
// durable stores would hold after that point.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildHarness, NOW, FUL } from '../../operations/test/fixtures/order-harness.ts';
import { MemoryOperationLedger, requestFingerprint } from '../../operations/src/ledger.ts';
import { placeOrder, captureIfVerified, reconcileRelease, cancelBooking } from '../src/orchestrator.ts';
import { PaymentRefusedError } from '../../payments/src/authority.ts';

const BOOKING = '0b0e3c3a-1111-4d2a-9f00-abcdef0123aa';
const LATER = '2026-11-12T10:30:00Z'; // after the hold expiry used by the harness (10:00)

function clock(start: string) {
  let ms = Date.parse(start);
  return {
    now: () => new Date(ms).toISOString(),
    advance: (seconds: number) => { ms += seconds * 1000; },
  };
}

// A call that never returns: the process is gone, and nothing after this point runs.
const neverReturns = <T>(): Promise<T> => new Promise<T>(() => {});
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('supplier order recovery (memory doubles)', () => {
  test('S2: the ledger recorded the order, the database did not: recovered by id, with no second order', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realRecord = h.bookings.recordOrder.bind(h.bookings);
    h.bookings.recordOrder = async () => { throw new Error('crash: before the order is recorded'); };
    await assert.rejects(placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW), /crash/);
    h.bookings.recordOrder = realRecord;

    const rec = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal(h.supplier.orderCount(), 1, 'no second order');
  });

  test('S3: the order is recorded, the crash comes before partner_ordered: the booking moves on without a second order', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realTransition = h.bookings.transition.bind(h.bookings);
    h.bookings.transition = async (id, to, event, supplierName, at) => {
      if (to === 'partner_ordered') throw new Error('crash: before partner_ordered');
      return realTransition(id, to, event, supplierName, at);
    };
    await assert.rejects(placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW), /crash/);
    h.bookings.transition = realTransition;

    const rec = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal(h.supplier.orderCount(), 1);
  });

  test('S1: the supplier created the order, then the crash came before the ledger completed. NOT recovered: locked, never ordered twice', async () => {
    const c = clock(NOW);
    const ledger = new MemoryOperationLedger(c.now);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realComplete = ledger.complete.bind(ledger);
    ledger.complete = async (id, owner, outcome, correlation) => {
      if (outcome.outcome === 'succeeded') throw new Error('crash: after the supplier order, before the ledger completed');
      return realComplete(id, owner, outcome, correlation);
    };
    await assert.rejects(placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW), /crash/);
    assert.equal(h.supplier.orderCount(), 1, 'the supplier holds an order');
    assert.equal((await h.bookings.load(BOOKING))?.orderId ?? null, null, 'the order id was never persisted');

    c.advance(301); // the lease lapses
    ledger.complete = realComplete;
    const rec = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'order_unknown');
    assert.equal((await h.bookings.load(BOOKING))?.orderId ?? null, null, 'still not recovered: no lookup by idempotency key exists');
    assert.equal(h.supplier.orderCount(), 1, 'no second order');
    assert.equal(h.supplier.calls.filter((call) => call === 'create').length, 1, 'the supplier was asked to create once');
  });

  test('S4: the crash came during the supplier call, after the order was created and before any reply: same outcome as S1', async () => {
    const c = clock(NOW);
    const ledger = new MemoryOperationLedger(c.now);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realCreate = h.supplier.createOrder!.bind(h.supplier);
    h.supplier.createOrder = async (...args: Parameters<typeof realCreate>) => {
      await realCreate(...args);
      return neverReturns();
    };
    void placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    await settle();
    assert.equal(h.supplier.orderCount(), 1);

    c.advance(301);
    h.supplier.createOrder = realCreate;
    const rec = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'order_unknown');
    assert.equal(h.supplier.orderCount(), 1, 'no second order');
  });

  test('S5: the crash came before the supplier was called. Nothing was sent, but the booking stays locked after the lease lapses', async () => {
    const c = clock(NOW);
    const ledger = new MemoryOperationLedger(c.now);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const booking = await h.bookings.load(BOOKING);
    await ledger.begin({
      operationType: 'supplier.order',
      idempotencyKey: `booking:${BOOKING}:supplier_order:1`,
      subjectRef: BOOKING,
      fingerprint: requestFingerprint({ bookingId: BOOKING, paymentId: h.paymentId, totalMinor: booking!.displayAmountMinor, passengers: 1 }),
      actorLabel: 'backend:fulfilment',
      correlationId: 'crashed-before-send',
      owner: 'crashed-worker',
      leaseSeconds: 300,
    });
    c.advance(301);
    const rec = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(h.supplier.orderCount(), 0, 'nothing was sent');
    assert.equal(rec.status, 'order_unknown', 'over-conservative: the booking is locked although nothing was sent');
    assert.match(rec.lockedReason ?? '', /Nothing is sent again/);
  });
});

describe('capture recovery (memory doubles)', () => {
  async function verified(c = clock(NOW)) {
    const ledger = new MemoryOperationLedger(c.now);
    const h = await buildHarness({ bookingId: BOOKING, ledger, status: 'verified' });
    const captures = { sent: 0 };
    const realCapture = h.payments.capture!.bind(h.payments);
    return { c, ledger, h, captures, realCapture };
  }

  test('C1a (D1): the crash came before the provider was reached. The abandoned attempt lapses to unknown and reconciles to not captured', async () => {
    const { c, ledger, h, captures } = await verified();
    h.payments.capture = () => { captures.sent += 1; return neverReturns(); };
    void captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    await settle();
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'in_progress');

    c.advance(301);
    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'verified', 'the booking is not moved on without evidence');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised', 'the provider showed no capture, so the authorisation stands');
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'failed_retryable');
    assert.equal(captures.sent, 1, 'nothing was sent by the reconciliation');
  });

  test('C1b (D1): the crash came during the provider capture. The provider captured, GO reconciles to captured and never sends again', async () => {
    const { c, ledger, h, captures, realCapture } = await verified();
    h.payments.capture = async (ref, amount, key) => {
      captures.sent += 1;
      await realCapture(ref, amount, key);
      return neverReturns();
    };
    void captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    await settle();
    assert.equal((await h.payments.getStatus(h.paymentAuth.get(h.paymentId)!.providerReference)).state, 'captured');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'capture_requested', 'GO has not seen the capture yet');

    c.advance(301);
    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'captured');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'captured');
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'succeeded');
    assert.equal(captures.sent, 1, 'the capture was sent once');
  });

  test('C2 (D2): the database committed the request, and the reply was lost. The outcome is unknown, reconciled to not captured, and nothing is sent', async () => {
    const { ledger, h, captures, realCapture } = await verified();
    h.payments.capture = async (ref, amount, key) => { captures.sent += 1; return realCapture(ref, amount, key); };
    const realRequest = h.paymentAuth.requestCapture.bind(h.paymentAuth);
    h.paymentAuth.requestCapture = async (id, workflow) => {
      await realRequest(id, workflow);
      throw new Error('the reply was lost after the database committed');
    };
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'unknown', 'ambiguous, so unknown and not "not sent"');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'capture_requested');

    h.paymentAuth.requestCapture = realRequest;
    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'verified');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised', 'the provider showed no capture');
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'failed_retryable');
    assert.equal(captures.sent, 0, 'nothing was sent');
  });

  test('C2b (D2): an explicit database refusal is the only proof that nothing was recorded', async () => {
    const { ledger, h, captures } = await verified();
    h.paymentAuth.requestCapture = async () => { throw new PaymentRefusedError('refused: nothing changed'); };
    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'failed_retryable');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised');
    assert.match(rec.blockedReason ?? '', /refused by the database/);
    assert.equal(captures.sent, 0);
  });

  test('C2c (D2): an ambiguous failure with nothing recorded is unknown, not "not sent", and reconciles without a send', async () => {
    const { ledger, h, captures, realCapture } = await verified();
    h.payments.capture = async (ref, amount, key) => { captures.sent += 1; return realCapture(ref, amount, key); };
    h.paymentAuth.requestCapture = async () => { throw new Error('connection reset'); };
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'unknown');
    assert.doesNotMatch(rec.blockedReason ?? '', /refused by the database/);
    assert.equal(captures.sent, 0);

    // The database recorded nothing, so the provider reports authorised and the reconciliation records not captured.
    const again = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(again.status, 'verified');
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'failed_retryable');
    assert.equal(captures.sent, 0, 'nothing was sent');
  });

  test('C4: the provider captured and GO recorded it, then the crash came before the ledger completed. The next check moves the booking on, sending nothing', async () => {
    const { h, captures, realCapture } = await verified();
    h.payments.capture = async (ref, amount, key) => { captures.sent += 1; return realCapture(ref, amount, key); };
    const realComplete = h.deps.ledger.complete.bind(h.deps.ledger);
    h.deps.ledger.complete = async (id, owner, outcome, correlation) => {
      if (outcome.outcome === 'succeeded') throw new Error('crash: before the ledger completed');
      return realComplete(id, owner, outcome, correlation);
    };
    await assert.rejects(captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW), /crash/);
    h.deps.ledger.complete = realComplete;
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'captured');

    const rec = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(rec.status, 'captured');
    assert.equal(captures.sent, 1);
  });
});

describe('refund recovery (memory doubles)', () => {
  test('R1: the provider refunded, the crash came before GO confirmed. The retry sends nothing and states that no path exists', async () => {
    const c = clock(NOW);
    const ledger = new MemoryOperationLedger(c.now);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    await h.bookings.transition(BOOKING, 'verified', 'tickets_verified_for_test', null, NOW);
    await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);

    const realRefund = h.payments.refund!.bind(h.payments);
    let refunds = 0;
    h.payments.refund = async (ref, amount, key) => { refunds += 1; return realRefund(ref, amount, key); };
    const realConfirm = h.paymentAuth.confirmRefund.bind(h.paymentAuth);
    h.paymentAuth.confirmRefund = async () => { throw new Error('crash: after the provider refund'); };
    await assert.rejects(cancelBooking(h.deps, FUL, BOOKING, h.passengers, NOW), /crash/);
    assert.equal(refunds, 1);
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'refund_pending');

    c.advance(301);
    h.paymentAuth.confirmRefund = realConfirm;
    const retry = await cancelBooking(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(refunds, 1, 'the refund is never sent again');
    assert.match(retry.blockedReason ?? '', /Nothing is sent again/);
    assert.match(retry.blockedReason ?? '', /No refund reconciliation path is implemented yet/);
  });
});

describe('payment release when the provider does not confirm it (D4, memory doubles)', () => {
  test('D4a: the release reply was lost after the provider released. The booking is not expired until the release is confirmed; nothing is re-sent', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realRelease = h.payments.release!.bind(h.payments);
    let releases = 0;
    h.payments.release = async (ref, key) => {
      releases += 1;
      await realRelease(ref, key);
      throw new Error('the reply was lost');
    };

    const first = await placeOrder(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(first.status, 'authorised', 'not expired: the release is not confirmed');
    assert.match(first.blockedReason ?? '', /not confirmed/);
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised', 'GO has not recorded the release');

    const second = await placeOrder(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(second.status, 'authorised');
    assert.equal(releases, 1, 'the release is not sent again');
    assert.equal(h.supplier.orderCount(), 0, 'nothing is ordered on an authorisation that may be released');

    h.payments.release = realRelease;
    const resolved = await reconcileRelease(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(resolved.status, 'expired', 'the provider confirmed the release, and the hold had lapsed');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'released');
    assert.equal((await ledger.byKey('payment.release', `${h.paymentAuth.get(h.paymentId)!.reference}:release:1`))?.status, 'succeeded');
  });

  test('D4b: the provider still holds the authorisation. Reconciliation records that the release was not applied, and no later call sends it again', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realRelease = h.payments.release!.bind(h.payments);
    let releases = 0;
    h.payments.release = async () => { releases += 1; throw new Error('timeout before the provider acted'); };
    await placeOrder(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(releases, 1);

    const reconciled = await reconcileRelease(h.deps, FUL, BOOKING, h.passengers, LATER);
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:release:1`;
    assert.equal(reconciled.status, 'authorised');
    assert.equal((await ledger.byKey('payment.release', key))?.status, 'failed_retryable');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised');

    // The provider was not released, but a failed_retryable release is not sent again: the booking stays locked, and nothing is ordered.
    h.payments.release = realRelease;
    const later = await placeOrder(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(later.status, 'authorised');
    assert.match(later.blockedReason ?? '', /not confirmed/);
    const again = await reconcileRelease(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(again.status, 'authorised');
    assert.equal(releases, 1, 'the release is never sent a second time');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'authorised');
  });

  test('D4c: a fare change releases the authorisation, the release is unconfirmed. The booking is not failed, and nothing is ordered on it', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const realPrice = h.supplier.priceOffer!.bind(h.supplier);
    h.supplier.priceOffer = async (offer, now) => {
      const fresh = await realPrice(offer, now);
      return { ...fresh, supplierPrice: { ...fresh.supplierPrice, amountMinor: fresh.supplierPrice.amountMinor + 1 } };
    };
    const realRelease = h.payments.release!.bind(h.payments);
    h.payments.release = async () => { throw new Error('reply lost'); };

    const first = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(first.status, 'authorised', 'not failed while the release is unconfirmed');
    assert.match(first.blockedReason ?? '', /not confirmed/);

    h.supplier.priceOffer = realPrice;
    h.payments.release = realRelease;
    const second = await placeOrder(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(second.status, 'authorised');
    assert.match(second.blockedReason ?? '', /not confirmed/);
    assert.equal(h.supplier.orderCount(), 0, 'nothing is ordered while the release is unconfirmed');
  });
});

// Retry is blocked after the provider reports a capture as not taken (final D1 change). No provider is approved for a
// same-key retry, so nothing sent once can be sent again by any later call, including a call from a new application instance.
describe('capture retry is blocked after a declined capture (memory doubles)', () => {
  test('a declined capture is recorded as failed_retryable, and repeated calls on one instance never send it again', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger, status: 'verified' });
    let captures = 0;
    // The provider answers the capture request but its state does not change: the capture was not taken.
    h.payments.capture = async (ref: string) => { captures += 1; return h.payments.getStatus(ref); };

    const first = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(captures, 1);
    assert.equal(first.status, 'verified');
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    assert.equal((await ledger.byKey('payment.capture_request', key))?.status, 'failed_retryable');
    assert.equal((await ledger.byKey('payment.capture_request', key))?.failureCode, 'capture_declined');

    for (let i = 0; i < 3; i += 1) {
      const again = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, LATER);
      assert.match(again.blockedReason ?? '', /Nothing is sent again/);
    }
    assert.equal(captures, 1, 'a repeated call never initiates another capture');
  });

  test('a new application instance over the same durable state cannot initiate the capture either', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger, status: 'verified' });
    let captures = 0;
    h.payments.capture = async (ref: string) => { captures += 1; return h.payments.getStatus(ref); };
    await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(captures, 1);

    // A new instance: new orchestrator dependencies, same ledger and same booking and payment state.
    const restarted = await buildHarness({ bookingId: BOOKING, ledger, status: 'verified', shared: h.shared });
    const record = await captureIfVerified(restarted.deps, FUL, BOOKING, restarted.passengers, LATER);
    assert.match(record.blockedReason ?? '', /Nothing is sent again/);
    assert.equal(captures, 1, 'the new instance does not send the capture');
  });

  test('a capture refused by the database is not a provider decline, and is not blocked (nothing was sent)', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger, status: 'verified' });
    const realRequest = h.paymentAuth.requestCapture.bind(h.paymentAuth);
    let refused = true;
    h.paymentAuth.requestCapture = async (...args: Parameters<typeof realRequest>) => {
      if (refused) throw new PaymentRefusedError('The database refused the capture request. Nothing changed.');
      return realRequest(...args);
    };
    await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, NOW);
    const key = `${h.paymentAuth.get(h.paymentId)!.reference}:capture:1`;
    assert.equal((await ledger.byKey('payment.capture_request', key))?.failureCode, 'capture_refused_by_database');

    refused = false;
    const retried = await captureIfVerified(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(retried.blockedReason, null, 'the retry proceeds: nothing reached the provider');
    assert.equal(h.paymentAuth.get(h.paymentId)?.status, 'captured');
  });
});

// The crash window (final D4 change): the provider released the authorisation and the release was recorded on the payment,
// but the process stopped before the booking moved. The booking must recover without any provider call, and nothing is ordered.
describe('release crash window is recovered from the recorded release (memory doubles)', () => {
  test('a booking still authorised, with its payment released, moves on without a provider call or an order', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const payment = h.paymentAuth.get(h.paymentId)!;
    let releases = 0;
    const realRelease = h.payments.release!.bind(h.payments);
    h.payments.release = async (ref: string, key: string) => { releases += 1; return realRelease(ref, key); };
    // The provider released the authorisation, and the payment was recorded as released. Then the process died.
    await realRelease(payment.providerReference, `${payment.reference}:release:1`);
    await h.paymentAuth.applyProviderEvent({
      provider: 'fixture', eventId: `release:${payment.id}:crash`, eventType: 'release_confirmed',
      providerReference: payment.providerReference, providerState: 'released', amountMinor: null, currency: null,
      occurredAtUtc: LATER, verification: 'provider_lookup', payloadSha256: '0'.repeat(64),
    });
    assert.equal(h.bookings.get(BOOKING)?.status, 'authorised', 'the crash left the booking authorised');

    const recovered = await placeOrder(h.deps, FUL, BOOKING, h.passengers, LATER);
    assert.equal(recovered.status, 'expired', 'the hold lapsed by the time of recovery');
    assert.equal(releases, 0, 'recovery sends no release');
    assert.equal(h.supplier.orderCount(), 0, 'nothing is ordered');
    assert.equal(h.bookings.get(BOOKING)?.status, 'expired');
  });

  test('reconcileRelease also recovers the window, and a second recovery changes nothing', async () => {
    const ledger = new MemoryOperationLedger(() => NOW);
    const h = await buildHarness({ bookingId: BOOKING, ledger });
    const payment = h.paymentAuth.get(h.paymentId)!;
    await h.payments.release!(payment.providerReference, `${payment.reference}:release:1`);
    await h.paymentAuth.applyProviderEvent({
      provider: 'fixture', eventId: `release:${payment.id}:crash`, eventType: 'release_confirmed',
      providerReference: payment.providerReference, providerState: 'released', amountMinor: null, currency: null,
      occurredAtUtc: NOW, verification: 'provider_lookup', payloadSha256: '0'.repeat(64),
    });
    const first = await reconcileRelease(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(first.status, 'failed', 'the hold is still open at NOW, so the booking fails rather than expires');
    const second = await reconcileRelease(h.deps, FUL, BOOKING, h.passengers, NOW);
    assert.equal(second.status, 'failed');
    assert.equal(h.supplier.orderCount(), 0);
  });
});
