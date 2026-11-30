// Builds the state an order or capture needs, from fixtures only. Used by the process worker and the integration tests.
// Every value is deterministic for a given booking id, so a fresh process rebuilds the same keys.
//
// Booking and payment state here is held by the TEST DOUBLES that apply the database's rules (memory-authorities.ts).
// The operation ledger is the real PostgreSQL ledger, and that is what these restart and concurrency tests check. Callers
// that need several harnesses to see one booking pass the same `shared` state to each (the concurrency test does).

import { FixtureOrderSupplier, type OrderKnobs } from '../../../fulfilment/src/fixture-orders.ts';
import type { FulfilmentDeps } from '../../../fulfilment/src/orchestrator.ts';
import { MemoryBookingAuthority, MemoryPaymentAuthority } from '../../../fulfilment/test/fixtures/memory-authorities.ts';
import type { HoldPassenger, Offer } from '../../../flights/src/supplier.ts';
import { FixturePaymentProvider } from '../../../payments/src/adapters/fixture.ts';
import { money } from '../../../core/src/money.ts';
import type { OperationLedger } from '../../src/ledger.ts';
import type { Actor } from '../../../auth/src/actor.ts';

export const NOW = '2026-11-12T09:30:00Z';
export const HOLD_EXPIRY = '2026-11-12T10:00:00Z';
export const FUL: Actor = { kind: 'system', service: 'fulfilment' };
const SECRET = 'fixture-secret';
const PAYMENT_ID = 'pay_harness';

export interface SharedState {
  readonly bookings: MemoryBookingAuthority;
  readonly paymentAuth: MemoryPaymentAuthority;
  readonly payments: FixturePaymentProvider;
}

export interface HarnessOptions {
  readonly bookingId: string;
  readonly ledger: OperationLedger;
  readonly knobs?: OrderKnobs;
  readonly externalLeaseSeconds?: number;
  readonly status?: 'authorised' | 'verified';
  readonly shared?: SharedState;
}

export interface Harness {
  readonly deps: FulfilmentDeps;
  readonly supplier: FixtureOrderSupplier;
  readonly payments: FixturePaymentProvider;
  readonly bookings: MemoryBookingAuthority;
  readonly paymentAuth: MemoryPaymentAuthority;
  readonly passengers: readonly HoldPassenger[];
  readonly offer: Offer;
  readonly paymentId: string;
  readonly shared: SharedState;
}

export async function buildHarness(options: HarnessOptions): Promise<Harness> {
  const supplier = new FixtureOrderSupplier(options.knobs ?? {});
  const [offer] = await supplier.search({
    origin: 'LOS', destination: 'LHR', departureDate: '2026-12-01', passengers: 1, cabin: 'economy', displayCurrency: 'NGN',
  });
  const passengers: HoldPassenger[] = [{ type: 'adult', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-14', nationality: 'NG' }];

  let shared = options.shared;
  if (!shared) {
    const bookings = new MemoryBookingAuthority();
    const paymentAuth = new MemoryPaymentAuthority(bookings);
    const payments = new FixturePaymentProvider(SECRET);
    const amount = money(offer.displayPrice.amountMinor, 'NGN');
    // The payment reference is the one the capture key is derived from, so a restarted process rebuilds the same key.
    const reference = `booking:${options.bookingId}:payment_authorise:1`;
    bookings.seed({
      id: options.bookingId, status: options.status ?? 'authorised', offer, holdExpiresAtUtc: HOLD_EXPIRY,
      displayAmountMinor: offer.displayPrice.amountMinor, displayCurrency: 'NGN', livePaymentId: PAYMENT_ID,
    });
    const initiated = await payments.initiate({ reference, amount, customerEmail: 'ada@example.com', expiresAtUtc: HOLD_EXPIRY, mode: 'authorise' });
    payments.setState(initiated.providerRef, 'authorised', amount);
    paymentAuth.seed({
      id: PAYMENT_ID, bookingId: options.bookingId, provider: 'fixture', providerReference: initiated.providerRef, reference,
      amountMinor: amount.amountMinor, currency: 'NGN', status: 'authorised', capturedMinor: 0, refundedMinor: 0, expiresAtUtc: HOLD_EXPIRY,
    });
    shared = { bookings, paymentAuth, payments };
  }

  const deps: FulfilmentDeps = {
    supplier,
    payments: shared.payments,
    paymentAuthority: shared.paymentAuth,
    bookings: shared.bookings,
    ledger: options.ledger,
    externalLeaseSeconds: options.externalLeaseSeconds,
  };
  return {
    deps, supplier, payments: shared.payments, bookings: shared.bookings, paymentAuth: shared.paymentAuth,
    passengers, offer, paymentId: PAYMENT_ID, shared,
  };
}
