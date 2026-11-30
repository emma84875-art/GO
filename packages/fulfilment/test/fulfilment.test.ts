// Fulfilment tests (Phase 19.3, docs/27). Every supplier and payment provider here is a DEVELOPMENT FIXTURE, and the
// booking and payment authorities are TEST DOUBLES that apply the database's rules. Passing these proves the orchestrator's
// state machine, idempotency, recovery and money-safety logic. It does NOT prove that Duffel or any airline behaves this
// way, and the PostgreSQL integration tests (packages/fulfilment/test/fulfilment.integration.test.ts) prove the database side.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { FixtureOrderSupplier, type OrderKnobs } from '../src/fixture-orders.ts';
import type { FulfilmentRecord } from '../src/record.ts';
import {
  placeOrder, pollTicketing, captureIfVerified, cancelBooking, reconcileCapture, type FulfilmentDeps,
} from '../src/orchestrator.ts';
import { MemoryOperationLedger } from '../../operations/src/ledger.ts';
import { customerStatus, canMove, move, type FulfilmentStatus } from '../src/status.ts';
import { customerScreen } from '../src/customer-view.ts';
import { passengersFor, ticketsFor } from '../src/privacy.ts';
import { FixturePaymentProvider } from '../../payments/src/adapters/fixture.ts';
import { money } from '../../core/src/money.ts';
import type { HoldPassenger } from '../../flights/src/supplier.ts';
import type { Actor } from '../../auth/src/actor.ts';
import { MemoryBookingAuthority, MemoryPaymentAuthority } from './fixtures/memory-authorities.ts';

const FUL: Actor = { kind: 'system', service: 'fulfilment' };

const NOW = '2026-11-12T09:30:00Z';
const SECRET = 'fixture-secret';
const BOOKING = '0b0e3c3a-1111-4d2a-9f00-abcdef012345';
const PAYMENT = 'pay_1';

function passengers(adults: number): HoldPassenger[] {
  const names = ['Ada', 'Tunde', 'Ifeoma', 'Chidi'];
  return Array.from({ length: adults }, (_, i) => ({
    type: 'adult' as const, firstName: names[i], lastName: 'Okafor', dateOfBirth: '1990-05-14', nationality: 'NG',
  }));
}

// A booking whose payment is authorised at the provider and in the payment authority, and whose booking is 'authorised'.
async function setup(knobs: OrderKnobs = {}, adults = 1, holdExpiresAtUtc = '2026-11-12T10:00:00Z') {
  const supplier = new FixtureOrderSupplier(knobs);
  const [offer] = await supplier.search({
    origin: 'LOS', destination: 'LHR', departureDate: '2026-12-01', passengers: adults, cabin: 'economy', displayCurrency: 'NGN',
  });
  const payments = new FixturePaymentProvider(SECRET);
  const bookings = new MemoryBookingAuthority();
  const paymentAuth = new MemoryPaymentAuthority(bookings);
  const amount = money(offer.displayPrice.amountMinor, 'NGN');
  const reference = `booking:${BOOKING}:payment_start:1`;

  bookings.seed({
    id: BOOKING, status: 'quoted', offer, holdExpiresAtUtc,
    displayAmountMinor: offer.displayPrice.amountMinor, displayCurrency: 'NGN', livePaymentId: PAYMENT,
  });
  const initiated = await payments.initiate({ reference, amount, customerEmail: 'ada@example.com', expiresAtUtc: holdExpiresAtUtc, mode: 'authorise' });
  payments.setState(initiated.providerRef, 'authorised', amount);
  paymentAuth.seed({
    id: PAYMENT, bookingId: BOOKING, provider: 'fixture', providerReference: initiated.providerRef, reference,
    amountMinor: amount.amountMinor, currency: 'NGN', status: 'authorised', capturedMinor: 0, refundedMinor: 0, expiresAtUtc: holdExpiresAtUtc,
  });
  await bookings.transition(BOOKING, 'authorised', 'payment_authorised', null, NOW);

  const deps: FulfilmentDeps = { supplier, payments, paymentAuthority: paymentAuth, bookings, ledger: new MemoryOperationLedger(() => NOW) };
  return { deps, supplier, payments, bookings, paymentAuth, offer };
}

const P1 = passengers(1);

describe('state machine', () => {
  test('the approved sequence is the only way to a confirmed booking', () => {
    assert.equal(canMove('authorised', 'partner_ordered'), true);
    assert.equal(canMove('partner_ordered', 'tickets_issued'), true);
    assert.equal(canMove('tickets_issued', 'verified'), true);
    assert.equal(canMove('verified', 'captured'), true);
    assert.equal(canMove('captured', 'confirmed'), true, 'confirmation follows capture');
    assert.equal(canMove('tickets_issued', 'captured'), false, 'no capture before GO verification');
    assert.equal(canMove('verified', 'confirmed'), false, 'no confirmation without capture');
    assert.equal(canMove('authorised', 'confirmed'), false, 'never straight from authorised');
  });

  test('illegal moves throw and the state does not change', () => {
    assert.throws(() => move('refunded', 'confirmed'), RangeError);
    assert.throws(() => move('failed', 'tickets_issued'), RangeError);
  });

  test('customer copy never says confirmed unless the booking is confirmed', () => {
    const statuses: FulfilmentStatus[] = ['quoted', 'authorised', 'partner_ordered', 'ticketing_pending', 'tickets_issued',
      'partially_fulfilled', 'order_unknown', 'ticketing_unknown', 'verified', 'captured', 'failed', 'expired',
      'cancellation_pending', 'cancelled', 'refund_pending', 'refunded'];
    for (const s of statuses) {
      assert.notEqual(customerStatus(s).headline, 'Booking confirmed', s);
    }
    assert.equal(customerStatus('confirmed').headline, 'Booking confirmed');
  });

  test('tickets are shown to the customer only once GO has verified them', () => {
    assert.equal(customerStatus('tickets_issued').showTickets, false);
    assert.equal(customerStatus('verified').showTickets, true);
    assert.equal(customerStatus('confirmed').showTickets, true);
  });
});

describe('partner-funded issuance (fixture)', () => {
  test('the partner funds the order: tickets are read back as issued, and GO never pays the supplier', async () => {
    const { deps, supplier } = await setup();
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal(rec.documents.length, 1);
    assert.match(rec.documents[0].number, /^FX-/, 'fixture ticket numbers are obviously fake');
    assert.equal(supplier.calls.filter((c) => c === 'pay').length, 0, 'GO never pays a supplier');
    assert.equal(rec.blockedReason, null);
  });

  test('the order is recorded in the booking authority as coverage only, with no ticket numbers', async () => {
    const { deps, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const row = bookings.get(BOOKING)!;
    assert.ok(row.orderId, 'the supplier order id is recorded');
    assert.deepEqual(row.ticketCoverage, [{ passengerIndex: 0, issued: true }]);
    assert.equal(JSON.stringify(row).includes('FX-'), false, 'no ticket number is stored');
  });

  test('GO does not capture until it has verified the tickets, and the customer sees no tickets yet', async () => {
    const { deps, paymentAuth } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const out = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(out.status, 'tickets_issued', 'capture is refused before verification');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised');
    assert.equal(customerScreen(out).tickets.length, 0);
  });

  test('history records every change in order', async () => {
    const { deps, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const steps = (await bookings.history(BOOKING)).map((h) => h.to);
    assert.deepEqual(steps, ['quoted', 'authorised', 'partner_ordered', 'tickets_issued']);
  });
});

describe('verified capture (GO verification stands in for a test)', () => {
  test('after verification the capture is requested, sent once, and confirmed by the provider lookup', async () => {
    const { deps, payments, paymentAuth, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    const captures = { n: 0 };
    const real = payments.capture!.bind(payments);
    payments.capture = async (...args: Parameters<typeof real>) => { captures.n += 1; return real(...args); };

    const rec = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'captured');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'captured');
    assert.equal(paymentAuth.get(PAYMENT)?.capturedMinor, paymentAuth.get(PAYMENT)?.amountMinor);
    assert.equal(captures.n, 1);
    assert.equal((await captureIfVerified(deps, FUL, BOOKING, P1, NOW)).status, 'captured', 'a repeat does nothing');
    assert.equal(captures.n, 1, 'the provider is not asked again');
  });

  test('a lost reply to the capture is never resent: it is reconciled from the provider', async () => {
    const { deps, payments, paymentAuth, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    const captures = { n: 0 };
    const real = payments.capture!.bind(payments);
    payments.capture = async (...args: Parameters<typeof real>) => {
      captures.n += 1;
      await real(...args); // the provider captures ...
      throw new Error('the reply was lost'); // ... and the reply is lost
    };
    const first = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(first.status, 'verified', 'the booking is not moved on without evidence');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'capture_requested');

    // The next check reads the provider's status (it resolves the capture) and never sends the capture again.
    const again = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(again.status, 'captured');
    assert.equal(captures.n, 1, 'an unknown capture is never sent again');

    const resolved = await reconcileCapture(deps, FUL, BOOKING, P1, NOW);
    assert.equal(resolved.status, 'captured', 'the provider showed the capture, so the booking is captured');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'captured');
    assert.equal(captures.n, 1);
  });

  test('a capture the provider did not take returns the payment to authorised, and the booking stays verified', async () => {
    const { deps, payments, paymentAuth, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    payments.capture = async (providerRef: string) => {
      payments.setState(providerRef, 'authorised');
      return payments.getStatus(providerRef);
    };
    const rec = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'verified');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised');
    assert.match(rec.blockedReason ?? '', /did not take the capture/);
  });
});

describe('delayed ticket issuance', () => {
  test('no capture while tickets are not yet issued, and no tickets shown', async () => {
    const { deps, paymentAuth } = await setup({ pollsBeforeTicketing: 2 });
    let rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'ticketing_pending');

    const early = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(early.status, 'ticketing_pending', 'capture is not attempted before tickets');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised');
    assert.equal(customerScreen(early).tickets.length, 0);

    rec = await pollTicketing(deps, FUL, BOOKING, P1, NOW);
    rec = await pollTicketing(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'tickets_issued');
    assert.equal((await captureIfVerified(deps, FUL, BOOKING, P1, NOW)).status, 'tickets_issued', 'still not verified by GO');
  });
});

describe('duplicate requests', () => {
  test('repeating the order step never creates a second order', async () => {
    const { deps, supplier } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(supplier.orderCount(), 1);
    assert.equal(supplier.calls.filter((c) => c === 'create').length, 1);
  });

  test('a repeated capture request does nothing while the tickets are unverified', async () => {
    const { deps, paymentAuth } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    const again = await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    assert.equal(again.status, 'tickets_issued');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised');
    assert.equal(paymentAuth.get(PAYMENT)?.capturedMinor, 0);
  });
});

describe('crash recovery', () => {
  test('an order created but not yet recorded is recovered from the supplier, and no second order is made', async () => {
    const { deps, supplier, bookings } = await setup();
    const realRecord = bookings.recordOrder.bind(bookings);
    let failOnce = true;
    bookings.recordOrder = async (...args: Parameters<typeof realRecord>) => {
      if (failOnce) { failOnce = false; throw new Error('the process stopped here'); }
      return realRecord(...args);
    };
    await assert.rejects(placeOrder(deps, FUL, BOOKING, P1, NOW), /stopped here/);
    assert.equal(bookings.get(BOOKING)?.orderId, null, 'the database does not yet hold the order');
    assert.equal(supplier.orderCount(), 1, 'the order exists at the supplier');

    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'tickets_issued', 'recovered from the supplier');
    assert.equal(supplier.orderCount(), 1, 'no second order');
    assert.equal(supplier.calls.filter((c) => c === 'create').length, 1);
  });

  test('a locked booking is never re-ordered automatically', async () => {
    const { deps, supplier } = await setup({ timeoutOnCreateAfterCreating: true });
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(supplier.calls.filter((c) => c === 'create').length, 1);
  });

  test('a cancellation whose supplier reply was lost stays pending and is not sent again', async () => {
    const { deps, supplier } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const realCancel = supplier.cancelOrder!.bind(supplier);
    supplier.cancelOrder = async (orderId: string, key: string) => {
      await realCancel(orderId, key);
      throw new Error('the reply was lost');
    };
    const first = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(first.status, 'cancellation_pending');
    const second = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(second.status, 'cancellation_pending');
    assert.equal(supplier.calls.filter((c) => c === 'cancel').length, 1, 'the cancel was sent once');
  });
});

describe('supplier timeouts', () => {
  test('a lost reply after the order was created locks the booking and keeps the authorisation', async () => {
    const { deps, supplier, paymentAuth } = await setup({ timeoutOnCreateAfterCreating: true });
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'order_unknown');
    assert.match(rec.lockedReason ?? '', /Nothing is sent again/);
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised', 'not released: an order may exist');
    assert.equal(supplier.orderCount(), 1, 'the order really exists in the fixture');
  });

  test('a supplier that asks GO to pay for tickets is refused: the booking is blocked and nothing is paid', async () => {
    const { deps, supplier, paymentAuth } = await setup({ supplierDemandsGoPayment: true });
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'partner_ordered');
    assert.match(rec.blockedReason ?? '', /GO does not fund supplier tickets/);
    assert.equal(supplier.calls.filter((c) => c === 'pay').length, 0, 'GO never pays a supplier');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised', 'the customer authorisation is kept, not captured or released');
  });
});

describe('price changes and expiry before an order', () => {
  test('a fare change before the order fails the booking and releases the authorisation', async () => {
    const { deps, supplier, paymentAuth } = await setup();
    const base = supplier.priceOffer.bind(supplier);
    supplier.priceOffer = async (o, now) => {
      const fresh = await base(o, now);
      return { ...fresh, supplierPrice: { amountMinor: fresh.supplierPrice.amountMinor + 1, currency: 'USD' } };
    };
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'failed');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'released');
    assert.equal(supplier.orderCount(), 0);
  });

  test('a hold that lapsed before ordering expires and releases the authorisation', async () => {
    const { deps, supplier, paymentAuth } = await setup({}, 1, '2026-11-12T10:00:00Z');
    const rec = await placeOrder(deps, FUL, BOOKING, P1, '2026-11-12T11:00:00Z');
    assert.equal(rec.status, 'expired');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'released');
    assert.equal(supplier.orderCount(), 0);
  });
});

describe('partial failure', () => {
  test('some tickets issued but not all: partially fulfilled, no capture, no confirmation', async () => {
    const P2 = passengers(2);
    const { deps, paymentAuth } = await setup({ ticketSeatsCovered: 'first_only' }, 2);
    const rec = await placeOrder(deps, FUL, BOOKING, P2, NOW);
    assert.equal(rec.status, 'partially_fulfilled');
    assert.equal((await captureIfVerified(deps, FUL, BOOKING, P2, NOW)).status, 'partially_fulfilled');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised');
    const screen = customerScreen(rec);
    assert.equal(screen.status.headline, 'Some tickets are not yet issued');
    assert.equal(screen.tickets.length, 0);
  });
});

describe('cancellations', () => {
  test('cancelling before GO verification releases the authorisation, and nothing is refunded', async () => {
    const { deps, paymentAuth } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const out = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(out.status, 'cancelled');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'released');
  });

  test('cancelling a captured payment refunds it once, through the provider lookup', async () => {
    const { deps, payments, paymentAuth, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    const refunds = { n: 0 };
    const real = payments.refund!.bind(payments);
    payments.refund = async (...args: Parameters<typeof real>) => { refunds.n += 1; return real(...args); };
    const out = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(out.status, 'refunded');
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'refunded');
    assert.equal(refunds.n, 1);
    const again = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(again.status, 'refunded', 'a repeated cancellation changes nothing');
    assert.equal(refunds.n, 1, 'the refund is not sent again');
  });

  test('an unknown refund is never sent again on a second cancellation request', async () => {
    const { deps, payments, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    await captureIfVerified(deps, FUL, BOOKING, P1, NOW);
    const refunds = { n: 0 };
    payments.refund = async () => { refunds.n += 1; throw new Error('the reply was lost'); };
    const first = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(first.status, 'refund_pending');
    const second = await cancelBooking(deps, FUL, BOOKING, P1, NOW);
    assert.equal(second.status, 'refund_pending', 'the refund stays unknown until a person reconciles it');
    assert.equal(refunds.n, 1, 'the refund was sent once');
  });

  test('a booking that was never ordered cannot be cancelled through this path', async () => {
    const { deps } = await setup();
    await assert.rejects(cancelBooking(deps, FUL, BOOKING, P1, NOW), RangeError);
  });
});

describe('privacy by role', () => {
  const sample: FulfilmentRecord = {
    bookingId: BOOKING, status: 'verified', intentId: 'x', offer: {} as never, passengers: passengers(1),
    totalMinor: 1, currency: 'NGN', holdExpiresAtUtc: NOW, orderId: 'o', bookingReference: 'R',
    documents: [{ type: 'electronic_ticket', number: 'FX-123456', passengerIndex: 0 }], lockedReason: null, blockedReason: null,
  };

  test('customers see names and full ticket numbers, not date of birth', () => {
    const p = passengersFor('customer', sample.passengers);
    assert.equal(p[0].name, 'Ada Okafor');
    assert.equal(p[0].dateOfBirth, undefined);
    assert.equal(ticketsFor('customer', sample.documents)[0].number, 'FX-123456');
  });

  test('support sees date of birth and nationality, but ticket numbers are masked', () => {
    assert.equal(passengersFor('support', sample.passengers)[0].dateOfBirth, '1990-05-14');
    assert.equal(ticketsFor('support', sample.documents)[0].number, '•••3456');
  });

  test('finance sees no personal details at all', () => {
    assert.deepEqual(passengersFor('finance', sample.passengers), []);
    assert.deepEqual(ticketsFor('finance', sample.documents), []);
  });

  test('the passenger model has no travel-document number field', () => {
    assert.equal(Object.keys(sample.passengers[0]).some((k) => /passport|document/i.test(k)), false);
  });
});

describe('screens never show tickets the supplier has not issued', () => {
  test('a ticketing_pending booking shows no tickets, even if documents were supplied', async () => {
    const { deps } = await setup({ pollsBeforeTicketing: 5 });
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const injected = { ...rec, documents: [{ type: 'electronic_ticket' as const, number: 'FX-000001', passengerIndex: 0 }] };
    assert.equal(customerScreen(injected).tickets.length, 0);
  });
});

describe('production ticketing gate', () => {
  test('production ticketing is refused without the owner gate and no order is created', async () => {
    const { deps, supplier } = await setup();
    const prodSupplier = Object.assign(Object.create(supplier), { mode: 'production' });
    const rec = await placeOrder({ ...deps, supplier: prodSupplier }, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'authorised');
    assert.match(rec.blockedReason ?? '', /disabled/);
    assert.equal(supplier.orderCount(), 0);
  });
});

describe('customer screen and internal reasons (regression)', () => {
  test('a locked booking shows the customer a neutral line, never the internal reconciliation text', async () => {
    const { deps } = await setup({ timeoutOnCreateAfterCreating: true });
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const internal = rec.lockedReason ?? '';
    assert.match(internal, /Nothing is sent again/, 'the internal reason still exists for staff');
    const shown = customerScreen(rec).lockedMessage ?? '';
    assert.ok(shown.length > 0);
    assert.ok(!/Reconcile|supplier may hold/i.test(shown));
  });
});

describe('production cancellation gate (regression)', () => {
  test('cancelling against a production supplier is refused while the owner gate is off', async () => {
    const { deps, supplier } = await setup();
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    const prodSupplier = Object.assign(Object.create(supplier), { mode: 'production' });
    const out = await cancelBooking({ ...deps, supplier: prodSupplier, productionEnabled: false }, FUL, BOOKING, P1, NOW);
    assert.equal(out.status, rec.status, 'status does not move');
    assert.match(out.blockedReason ?? '', /cancellation is disabled/i);
    assert.equal(supplier.calls.includes('cancel'), false, 'nothing was sent to the airline');
  });
});

describe('fulfilment actions enforce actors (regression)', () => {
  const ALICE_CUSTOMER: Actor = { kind: 'user', userId: 'cust-alice', role: 'customer', mfa: false };
  const ADMIN_NO_MFA: Actor = { kind: 'user', userId: 'admin-1', role: 'admin', mfa: false };
  const ADMIN_MFA: Actor = { kind: 'user', userId: 'admin-1', role: 'admin', mfa: true };

  test('a customer cannot place an order or cancel, and the record does not change', async () => {
    const { deps, bookings } = await setup();
    await assert.rejects(placeOrder(deps, ALICE_CUSTOMER, BOOKING, P1, NOW), /not permitted/);
    await assert.rejects(cancelBooking(deps, ALICE_CUSTOMER, BOOKING, P1, NOW), /not permitted/);
    assert.equal(bookings.get(BOOKING)?.status, 'authorised');
    assert.equal(deps.supplier.orderCount(), 0);
  });

  test('an admin without MFA cannot cancel; the same admin with MFA can', async () => {
    const { deps, bookings } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await assert.rejects(cancelBooking(deps, ADMIN_NO_MFA, BOOKING, P1, NOW), /multi-factor/);
    assert.equal(bookings.get(BOOKING)?.status, 'tickets_issued');
    const out = await cancelBooking(deps, ADMIN_MFA, BOOKING, P1, NOW);
    assert.equal(out.status, 'cancelled');
  });
});

describe('identity documents are never assumed (regression)', () => {
  test('an offer the supplier says requires identity documents is not ordered while collection is disabled', async () => {
    const { deps, bookings, supplier, offer } = await setup();
    bookings.replaceOffer(BOOKING, { ...offer, identityDocumentRequirement: 'required' } as typeof offer);
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'authorised');
    assert.match(rec.blockedReason ?? '', /requires identity documents/);
    assert.equal(supplier.orderCount(), 0);
  });

  test('an unknown requirement does not block (no assumption is made either way)', async () => {
    const { deps, offer } = await setup();
    assert.equal((offer as { identityDocumentRequirement?: string }).identityDocumentRequirement, undefined);
    const rec = await placeOrder(deps, FUL, BOOKING, P1, NOW);
    assert.notEqual(rec.blockedReason, 'x');
    assert.ok(['partner_ordered', 'tickets_issued', 'ticketing_pending', 'partially_fulfilled'].includes(rec.status));
  });
});

describe('owner gate on money movement (regression)', () => {
  test('capture at a production provider is refused while the owner gate is off, and nothing is sent', async () => {
    const { deps, payments, bookings, paymentAuth } = await setup();
    await placeOrder(deps, FUL, BOOKING, P1, NOW);
    await bookings.transition(BOOKING, 'verified', 'tickets_verified', null, NOW);
    const prodPayments = Object.assign(Object.create(payments), { mode: 'production' });
    let sent = 0;
    prodPayments.capture = async () => { sent += 1; throw new Error('must not be called'); };
    const rec = await captureIfVerified({ ...deps, payments: prodPayments, productionEnabled: false }, FUL, BOOKING, P1, NOW);
    assert.equal(rec.status, 'verified');
    assert.match(rec.blockedReason ?? '', /Production capture is disabled/);
    assert.equal(sent, 0);
    assert.equal(paymentAuth.get(PAYMENT)?.status, 'authorised', 'the payment is untouched');
  });
});
