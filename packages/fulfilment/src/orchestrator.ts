// Supplier order and ticket fulfilment on the database authority (Phase 19.3, docs/27). Phase 19.0 (docs/24) fixed the
// sequence; this module keeps it and makes every step recoverable:
//   authorise payment -> revalidate fare -> partner order -> partner issues tickets -> GO verifies tickets
//   -> capture the customer's payment -> confirm.
//
// GO never pays a supplier for ticket issuance. If a supplier says payment is due from GO, nothing is paid and the
// booking is not moved on. Ticket verification has no code path yet, so no booking reaches 'verified' or 'captured'
// in production (docs/27, blockers).
//
// Rules that hold throughout:
//   - PostgreSQL is the only record of booking status, supplier order id, booking reference, ticket coverage, hold
//     expiry and payment status (bookings and payments tables). Nothing here keeps that state in memory. A restart
//     resumes from the database.
//   - Every external write (supplier order, supplier cancel, payment capture request, release, refund) begins in the
//     operation ledger first, under a key derived from the booking or payment alone. The ledger decides whether the
//     write may be sent. An interrupted write becomes 'unknown' and is never sent again automatically.
//   - An order that the ledger shows as succeeded but that the database does not yet record is recovered: the order is
//     read back from the supplier by its id, and then recorded. No second order is created.
//   - Passengers are supplied by the caller of each request. They are never stored. Ticket numbers are returned only
//     from a live supplier read in the same call and are never written to the database.
//   - 'tickets_issued' is set only from supplier documents. 'verified' is set only by GO's own check (not built).
//     'captured' is set only after the provider confirms the capture by a lookup. Nothing is inferred.

import { createHash, randomUUID } from 'node:crypto';
import type { FlightOrderOperations, FlightSupplier, HoldPassenger, OrderSnapshot, TicketDocument } from '../../flights/src/supplier.ts';
import { SupplierUnavailableError } from '../../flights/src/supplier.ts';
import type { PaymentProvider, ProviderStatus } from '../../payments/src/provider.ts';
import { PaymentRefusedError, type PaymentAuthority, type PaymentRow } from '../../payments/src/authority.ts';
import { authorise, type Actor } from '../../auth/src/actor.ts';
import { requestFingerprint, type OperationLedger, type OperationRow, type OperationType } from '../../operations/src/ledger.ts';
import { money } from '../../core/src/money.ts';
import type { BookingAuthority, BookingRecord, TicketCoverage } from './booking-authority.ts';
import type { FulfilmentRecord } from './record.ts';
import { canMove, type FulfilmentStatus } from './status.ts';

// How long an external call may run before its operation counts as interrupted (docs/26, section 8: a guess).
const EXTERNAL_LEASE_SECONDS = 300;

type Currency = 'NGN' | 'USD' | 'GBP' | 'EUR';

export type OrderSupplier = FlightSupplier & Partial<FlightOrderOperations>;

export interface FulfilmentDeps {
  readonly supplier: OrderSupplier;
  readonly payments: PaymentProvider;
  readonly paymentAuthority: PaymentAuthority;
  readonly bookings: BookingAuthority;
  readonly ledger: OperationLedger;
  readonly externalLeaseSeconds?: number;
  readonly productionEnabled?: boolean; // owner gate: production ticketing and cancellation stay off until approved
}

// Statuses from which a supplier cancellation may begin.
const CANCELLABLE: readonly FulfilmentStatus[] = ['partner_ordered', 'ticketing_pending', 'partially_fulfilled', 'tickets_issued', 'verified', 'captured', 'confirmed'];

function leaseSeconds(deps: FulfilmentDeps): number {
  return deps.externalLeaseSeconds ?? EXTERNAL_LEASE_SECONDS;
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// A seat-occupying passenger is any passenger who is not an infant. Infant documents are not
// required by this rule. Confirm with the supplier before relying on it for infants.
export function seatPassengerIndexes(passengers: readonly HoldPassenger[]): number[] {
  return passengers.flatMap((p, index) => (p.type === 'infant' ? [] : [index]));
}

// Derives the fulfilment status from what the supplier says. Pure function: no inference.
export function statusFromSnapshot(snapshot: OrderSnapshot, passengers: readonly HoldPassenger[]): FulfilmentStatus {
  if (snapshot.cancelled) return 'cancellation_pending';
  // Awaiting payment from GO is not a state GO may act on. The booking stays at partner_ordered.
  if (snapshot.awaitingPayment) return 'partner_ordered';
  const seats = seatPassengerIndexes(passengers);
  const covered = new Set(snapshot.documents.map((d) => d.passengerIndex));
  const coveredSeats = seats.filter((index) => covered.has(index));
  if (seats.length > 0 && coveredSeats.length === seats.length) return 'tickets_issued';
  if (coveredSeats.length > 0) return 'partially_fulfilled';
  return 'ticketing_pending';
}

// What is stored for a supplier order: which passengers have an issued ticket. Ticket numbers are never stored.
export function coverageOf(snapshot: OrderSnapshot): TicketCoverage[] {
  const indexes = [...new Set(snapshot.documents.map((d) => d.passengerIndex))].sort((a, b) => a - b);
  return indexes.map((passengerIndex) => ({ passengerIndex, issued: true as const }));
}

// ---- Reading the record -------------------------------------------------------------------------------------------

async function bookingOf(deps: FulfilmentDeps, bookingId: string): Promise<BookingRecord> {
  const booking = await deps.bookings.load(bookingId);
  if (!booking) throw new RangeError('Unknown booking');
  return booking;
}

async function livePaymentOf(deps: FulfilmentDeps, booking: BookingRecord): Promise<PaymentRow | null> {
  return booking.livePaymentId ? deps.paymentAuthority.load(booking.livePaymentId) : null;
}

// Providers that may retry a capture or release the ledger holds as failed_retryable. A provider is listed only when it has a
// verified same-key idempotency guarantee AND an authoritative status lookup. None is approved, so the list is empty and no
// such retry is ever sent. An authorised status from the provider is not, by itself, permission to send again.
const RETRY_APPROVED_PROVIDERS: readonly string[] = [];

function retryPermitted(deps: FulfilmentDeps): boolean {
  return RETRY_APPROVED_PROVIDERS.includes(deps.payments.name);
}

// Internal text for staff, shown while a booking is locked. The stored status reason is an event name, not this text.
// No supplier lookup by idempotency key exists yet (docs/27, blockers), so an unknown order is not resolved automatically.
const LOCKED_REASON: Partial<Record<FulfilmentStatus, string>> = {
  order_unknown: 'The order request had no clear answer. The supplier may hold an order. Nothing is sent again, and no reconciliation path is implemented yet.',
  ticketing_unknown: 'The ticketing status is unknown. Nothing is sent again, and no reconciliation path is implemented yet.',
};

// Shown when a capture outcome is unknown. Nothing is sent again, and no automatic reconciliation of this kind is scheduled.
const CAPTURE_UNKNOWN = 'The capture outcome is unknown. Nothing is sent again. The outcome is read from the provider status when the booking is next checked.';

// Shown when a payment release is not confirmed by the provider. The authorisation may still be live, so nothing moves on.
const RELEASE_NOT_CONFIRMED = 'The authorisation release is not confirmed. The booking stays as it is, and nothing is ordered until the provider status is reconciled.';
const CAPTURE_RETRY_BLOCKED = 'The provider did not take the capture, and this provider has no approved same-key retry. Nothing is sent again. The booking stays verified until a person decides.';
const RELEASE_RETRY_BLOCKED = 'The provider still holds the authorisation, and no release retry is approved for this provider. Nothing is sent again. The booking stays as it is.';
const RELEASE_UNKNOWN ='The provider has not confirmed the release. The release stays unknown and nothing is sent again.';

function captureKey(payment: PaymentRow): string {
  return `${payment.reference}:capture:1`;
}

function captureFingerprint(payment: PaymentRow): string {
  return requestFingerprint({ paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency });
}

function releaseKey(payment: PaymentRow): string {
  return `${payment.reference}:release:1`;
}

// Builds the record for one call. documents are passed only when the supplier was read in that call.
function viewOf(
  booking: BookingRecord,
  passengers: readonly HoldPassenger[],
  payment: PaymentRow | null,
  documents: readonly TicketDocument[] = [],
  blockedReason: string | null = null,
): FulfilmentRecord {
  if (!booking.offer) throw new RangeError('A booking without an offer cannot be fulfilled');
  return {
    bookingId: booking.id,
    status: booking.status,
    intentId: payment?.id ?? '',
    offer: booking.offer,
    passengers,
    totalMinor: booking.displayAmountMinor,
    currency: booking.displayCurrency,
    holdExpiresAtUtc: booking.holdExpiresAtUtc ?? '',
    orderId: booking.orderId,
    bookingReference: booking.bookingReference,
    documents,
    lockedReason: LOCKED_REASON[booking.status] ?? null,
    blockedReason,
  };
}

// Reloads the booking and its live payment, then builds the record.
async function refreshed(
  deps: FulfilmentDeps,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  documents: readonly TicketDocument[] = [],
  blockedReason: string | null = null,
): Promise<FulfilmentRecord> {
  const booking = await bookingOf(deps, bookingId);
  return viewOf(booking, passengers, await livePaymentOf(deps, booking), documents, blockedReason);
}

// ---- Step 1: the supplier order -----------------------------------------------------------------------------------

// Creates the supplier order for an authorised booking, then pays nothing. The order is recorded in the database.
export async function placeOrder(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'fulfilment.order');
  const booking = await bookingOf(deps, bookingId);
  if (booking.status !== 'authorised') return viewOf(booking, passengers, await livePaymentOf(deps, booking));
  if (deps.supplier.mode === 'production' && deps.productionEnabled !== true) {
    return refreshed(deps, bookingId, passengers, [], 'Production ticketing is disabled.');
  }
  if (!booking.offer) throw new RangeError('A booking without an offer cannot be fulfilled');
  // Passport collection is not enabled. An offer that needs identity documents is not ordered.
  if (booking.offer.identityDocumentRequirement === 'required') {
    return refreshed(deps, bookingId, passengers, [], 'This airline requires identity documents. Document collection is not enabled, so no order is placed.');
  }
  const payment = await livePaymentOf(deps, booking);
  // The crash window: the release was recorded on the payment, but the booking did not move (D4).
  const settled = await settleReleasedHold(deps, booking, payment, passengers, nowUtc);
  if (settled) return settled;
  if (!payment || payment.status !== 'authorised') {
    return refreshed(deps, bookingId, passengers, [], 'No authorised payment exists for this booking, so no order is placed.');
  }
  if (!booking.holdExpiresAtUtc) return refreshed(deps, bookingId, passengers, [], 'No supplier hold is recorded for this booking.');

  // An earlier release attempt that is not confirmed leaves the authorisation possibly live. Nothing is ordered on it, and a
  // release the ledger holds as failed_retryable is not sent again (no approved same-key retry).
  const priorRelease = await deps.ledger.byKey('payment.release', releaseKey(payment));
  if (priorRelease && !(priorRelease.status === 'failed_retryable' && retryPermitted(deps))) {
    return refreshed(deps, bookingId, passengers, [], RELEASE_NOT_CONFIRMED);
  }

  // Hold window: if the hold has lapsed, no order can be made. Release the authorisation.
  if (Date.parse(booking.holdExpiresAtUtc) <= Date.parse(nowUtc)) {
    return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'expired', 'hold_lapsed_before_order', null, null);
  }

  // The ledger, not memory, decides whether an order was already requested. A restart cannot forget it.
  const orderKey = `booking:${bookingId}:supplier_order:1`;
  const owner = randomUUID();
  const begun = await deps.ledger.begin({
    operationType: 'supplier.order',
    idempotencyKey: orderKey,
    subjectRef: bookingId,
    fingerprint: requestFingerprint({ bookingId, paymentId: payment.id, totalMinor: booking.displayAmountMinor, passengers: passengers.length }),
    actorLabel: 'backend:fulfilment',
    correlationId: orderKey,
    owner,
    leaseSeconds: leaseSeconds(deps),
  });
  switch (begun.decision) {
    case 'already_succeeded':
      // The order exists but may not be recorded yet (an earlier process stopped after the ledger). Recover it.
      return recoverOrder(deps, bookingId, begun.resultRef, passengers, nowUtc);
    case 'needs_reconciliation':
      await deps.bookings.transition(bookingId, 'order_unknown', 'order_outcome_unknown', deps.supplier.name, nowUtc);
      return refreshed(deps, bookingId, passengers);
    case 'in_progress':
      return refreshed(deps, bookingId, passengers); // another process holds the live request. Nothing is sent from here.
    case 'started':
      break;
    default:
      return refreshed(deps, bookingId, passengers, [], `Order not sent: the operation ledger reports ${begun.decision}.`);
  }

  if (!deps.supplier.createOrder || !deps.supplier.priceOffer) {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_terminal', failureCode: 'supplier_cannot_order' }, orderKey);
    return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'failed', 'supplier_cannot_order', deps.supplier.name, 'Supplier does not support orders.');
  }

  // Revalidate the fare immediately before creating the order.
  const offer = booking.offer;
  try {
    const fresh = await deps.supplier.priceOffer(offer, nowUtc);
    if (fresh.supplierPrice.amountMinor !== offer.supplierPrice.amountMinor) {
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'fare_changed_before_order' }, orderKey);
      return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'failed', 'fare_changed_before_order', deps.supplier.name, 'The fare changed before the order was made.');
    }
  } catch (error) {
    if (error instanceof SupplierUnavailableError && error.reason === 'offer_expired') {
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'offer_expired' }, orderKey);
      return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'expired', 'fare_expired_before_order', deps.supplier.name, null);
    }
    if (error instanceof SupplierUnavailableError) {
      // Revalidation failed without an order. Nothing was created, so the authorisation can be released.
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'revalidation_failed' }, orderKey);
      return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'failed', 'revalidation_failed', deps.supplier.name, error.message);
    }
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'revalidation_error' }, orderKey);
    throw error;
  }

  // The request is recorded as begun in the ledger before the supplier is called. If the process stops here, the lease
  // lapses and the ledger marks the order unknown. It is never sent again on a guess.
  let created: Awaited<ReturnType<NonNullable<OrderSupplier['createOrder']>>>;
  try {
    created = await deps.supplier.createOrder(offer, passengers, orderKey, nowUtc);
  } catch (error) {
    if (error instanceof SupplierUnavailableError && (error.reason === 'timeout' || error.reason === 'provider_error')) {
      // The order may exist. Do not release, do not retry. Lock for reconciliation.
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: error.reason }, orderKey);
      await deps.bookings.transition(bookingId, 'order_unknown', 'order_request_failed_unclear', deps.supplier.name, nowUtc);
      return refreshed(deps, bookingId, passengers);
    }
    if (error instanceof SupplierUnavailableError) {
      // Definitive refusal: no order was created.
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_terminal', failureCode: error.reason }, orderKey);
      return releaseThenMove(deps, bookingId, payment, passengers, nowUtc, 'failed', `order_refused_${error.reason}`, deps.supplier.name, error.message);
    }
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'unexpected_error' }, orderKey);
    throw error;
  }
  await deps.ledger.complete(begun.operationId, owner, { outcome: 'succeeded', resultRef: created.orderId }, orderKey);
  return recordOrderAndAdvance(deps, bookingId, created.orderId, created.snapshot, passengers, nowUtc);
}

// Recovery: the ledger shows the order as created, but the database may not hold it. Read the order back by its id, then
// record it. Nothing is created and nothing is paid.
async function recoverOrder(
  deps: FulfilmentDeps,
  bookingId: string,
  orderId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  let snapshot: OrderSnapshot | null = null;
  if (deps.supplier.getOrder) {
    try {
      snapshot = await deps.supplier.getOrder(orderId);
    } catch {
      snapshot = null;
    }
  }
  if (snapshot) return recordOrderAndAdvance(deps, bookingId, orderId, snapshot, passengers, nowUtc);
  // The supplier could not be read, but the ledger proves the order exists. Adopt the order id now, keeping the coverage
  // already recorded. Tickets are read later, when the supplier answers.
  const booking = await bookingOf(deps, bookingId);
  await deps.bookings.recordOrder(bookingId, orderId, booking.bookingReference, booking.ticketCoverage);
  if (booking.status === 'authorised') {
    await deps.bookings.transition(bookingId, 'partner_ordered', 'order_adopted_from_ledger', deps.supplier.name, nowUtc);
  }
  return refreshed(deps, bookingId, passengers);
}

async function recordOrderAndAdvance(
  deps: FulfilmentDeps,
  bookingId: string,
  orderId: string,
  snapshot: OrderSnapshot,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  await deps.bookings.recordOrder(bookingId, orderId, snapshot.bookingReference, coverageOf(snapshot));
  const current = await bookingOf(deps, bookingId);
  if (current.status === 'authorised') {
    await deps.bookings.transition(bookingId, 'partner_ordered', 'order_created', deps.supplier.name, nowUtc);
  }
  return readAndFinish(deps, bookingId, passengers, nowUtc);
}

// Reads the order back from the supplier. If the supplier says payment is due from GO, the booking is not moved on and
// nothing is paid (Phase 19.0, D3).
async function readAndFinish(deps: FulfilmentDeps, bookingId: string, passengers: readonly HoldPassenger[], nowUtc: string): Promise<FulfilmentRecord> {
  const booking = await bookingOf(deps, bookingId);
  if (!booking.orderId || !deps.supplier.getOrder) return viewOf(booking, passengers, await livePaymentOf(deps, booking));
  let snapshot: OrderSnapshot;
  try {
    snapshot = await deps.supplier.getOrder(booking.orderId);
  } catch {
    return viewOf(booking, passengers, await livePaymentOf(deps, booking)); // read failed: keep the status and try again later
  }
  if (snapshot.awaitingPayment) {
    return viewOf(
      booking,
      passengers,
      await livePaymentOf(deps, booking),
      snapshot.documents,
      'The supplier asks GO to pay for ticket issuance. GO does not fund supplier tickets, so nothing was paid (docs/24, D3).',
    );
  }
  return finishFromSnapshot(deps, booking, snapshot, passengers, nowUtc);
}

async function finishFromSnapshot(
  deps: FulfilmentDeps,
  booking: BookingRecord,
  snapshot: OrderSnapshot,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  if (!booking.orderId) throw new RangeError('A supplier snapshot needs a recorded order');
  await deps.bookings.recordOrder(booking.id, booking.orderId, snapshot.bookingReference, coverageOf(snapshot));
  const next = statusFromSnapshot(snapshot, passengers);
  // Never force a move the table does not allow.
  if (next !== booking.status && canMove(booking.status, next)) {
    await deps.bookings.transition(booking.id, next, `supplier_reports_${next}`, deps.supplier.name, nowUtc);
  }
  return refreshed(deps, booking.id, passengers, snapshot.documents);
}

// Polls a booking whose tickets were not yet visible, or whose outcome was unknown.
export async function pollTicketing(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'fulfilment.poll');
  const booking = await bookingOf(deps, bookingId);
  if (!['partner_ordered', 'ticketing_pending', 'ticketing_unknown', 'partially_fulfilled'].includes(booking.status) || !booking.orderId) {
    return viewOf(booking, passengers, await livePaymentOf(deps, booking));
  }
  if (booking.status === 'ticketing_unknown') {
    // Clear the lock only when the supplier reports the order without a pending payment from GO.
    if (!deps.supplier.getOrder) return viewOf(booking, passengers, await livePaymentOf(deps, booking));
    let snapshot: OrderSnapshot;
    try {
      snapshot = await deps.supplier.getOrder(booking.orderId);
    } catch {
      return viewOf(booking, passengers, await livePaymentOf(deps, booking));
    }
    if (!snapshot.awaitingPayment) return finishFromSnapshot(deps, booking, snapshot, passengers, nowUtc);
    return viewOf(booking, passengers, await livePaymentOf(deps, booking), snapshot.documents);
  }
  return readAndFinish(deps, bookingId, passengers, nowUtc);
}

// ---- Step 2: capture, only after GO has verified the tickets ------------------------------------------------------

type CaptureResolution = { readonly kind: 'captured' } | { readonly kind: 'declined' } | { readonly kind: 'unknown'; readonly code: string };

// Reads the provider's own status and records what it shows, through the database's provider-event rules. It records
// nothing in the operation ledger; the caller does that. 'captured' is recorded only for the same amount and currency.
async function resolveCapture(deps: FulfilmentDeps, payment: PaymentRow, nowUtc: string): Promise<CaptureResolution> {
  let truth: ProviderStatus;
  try {
    truth = await deps.payments.getStatus(payment.providerReference);
  } catch {
    return { kind: 'unknown', code: 'capture_status_unreadable' };
  }
  const sameAmount = truth.amount.amountMinor === payment.amountMinor && truth.amount.currency === payment.currency;
  const common = {
    provider: deps.payments.name,
    providerReference: payment.providerReference,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    occurredAtUtc: nowUtc,
    verification: 'provider_lookup' as const,
    payloadSha256: digest(truth),
  };
  if (truth.state === 'captured' && sameAmount) {
    const result = await deps.paymentAuthority.applyProviderEvent({ ...common, eventId: `capture:${payment.id}:${nowUtc}`, eventType: 'capture_confirmed', providerState: 'captured' });
    return result === 'applied' || result === 'no_change' ? { kind: 'captured' } : { kind: 'unknown', code: 'capture_event_not_applied' };
  }
  if (truth.state === 'authorised' && sameAmount) {
    // 'no_change' means the payment is already authorised in GO, which is the same fact: the provider did not capture.
    const result = await deps.paymentAuthority.applyProviderEvent({ ...common, eventId: `capture_declined:${payment.id}:${nowUtc}`, eventType: 'capture_declined', providerState: 'authorised' });
    return result === 'applied' || result === 'no_change' ? { kind: 'declined' } : { kind: 'unknown', code: 'capture_decline_not_applied' };
  }
  return { kind: 'unknown', code: 'capture_unexpected' };
}

// Capture only after GO has verified the tickets. The database refuses the capture request otherwise, and the provider is
// not called. Every money condition is checked again here, before anything is recorded.
export async function captureIfVerified(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'payment.capture');
  const booking = await bookingOf(deps, bookingId);
  const payment = await livePaymentOf(deps, booking);
  if (booking.status !== 'verified') return viewOf(booking, passengers, payment);
  if (!payment) return refreshed(deps, bookingId, passengers, [], 'Payment not found. Nothing was captured.');

  // Recovery: the provider capture was confirmed, but the booking has not moved yet.
  if (payment.status === 'captured') {
    await deps.bookings.transition(bookingId, 'captured', 'payment_captured_after_verification', null, nowUtc);
    return refreshed(deps, bookingId, passengers);
  }
  // A capture already requested may have reached the provider. It is never sent again from here: reconciliation reads the
  // provider's status, and an abandoned attempt is lapsed to unknown first (D1).
  if (payment.status === 'capture_requested') return reconcileCapture(deps, actor, bookingId, passengers, nowUtc);
  if (payment.status !== 'authorised') return refreshed(deps, bookingId, passengers, [], `The payment is ${payment.status}. Nothing is sent.`);
  if (payment.amountMinor !== booking.displayAmountMinor || payment.currency !== booking.displayCurrency) {
    return refreshed(deps, bookingId, passengers, [], 'The payment amount does not match the booking summary. Nothing is sent.');
  }
  if (!deps.payments.capture) return refreshed(deps, bookingId, passengers, [], 'Provider capture is not available. Nothing is sent.');
  // Owner gate: money moves only at a production provider once the owner has approved production payments.
  if (deps.payments.mode === 'production' && deps.productionEnabled !== true) {
    return refreshed(deps, bookingId, passengers, [], 'Production capture is disabled. Nothing is sent.');
  }

  // The ledger decides whether the provider may be asked to capture. The key is the payment's own reference, so a retry
  // after a sent request never sends it again.
  const key = captureKey(payment);
  // A capture the provider reported as not taken is not sent again, because no provider is approved for same-key retry (D1).
  // A refusal by the database is different: nothing reached the provider, so it is not blocked here.
  const prior = await deps.ledger.byKey('payment.capture_request', key);
  if (prior?.status === 'failed_retryable' && prior.failureCode !== 'capture_refused_by_database' && !retryPermitted(deps)) {
    return refreshed(deps, bookingId, passengers, [], CAPTURE_RETRY_BLOCKED);
  }
  const owner = randomUUID();
  const begun = await deps.ledger.begin({
    operationType: 'payment.capture_request',
    idempotencyKey: key,
    subjectRef: payment.id,
    fingerprint: captureFingerprint(payment),
    actorLabel: 'backend:fulfilment',
    correlationId: key,
    owner,
    leaseSeconds: leaseSeconds(deps),
  });
  if (begun.decision === 'already_succeeded') {
    return refreshed(deps, bookingId, passengers, [], 'A capture was already requested. The provider status must be checked; nothing is sent again.');
  }
  // An attempt the ledger holds as unknown (an earlier ambiguous or abandoned attempt) is reconciled from the provider, never sent.
  if (begun.decision === 'needs_reconciliation') return reconcileCapture(deps, actor, bookingId, passengers, nowUtc);
  if (begun.decision !== 'started') {
    return refreshed(deps, bookingId, passengers, [], `Capture not sent: the operation ledger reports ${begun.decision}. Nothing is sent again.`);
  }

  // Step 1 in the database: records the request only. It is not proof that money moved.
  // Only an explicit refusal (nothing changed) is classified as not sent. Any other error may follow a recorded request, so
  // it is unknown and is reconciled from the provider. It is never sent again on a guess (D2).
  try {
    await deps.paymentAuthority.requestCapture(payment.id, 'fulfilment-capture');
  } catch (error) {
    if (error instanceof PaymentRefusedError) {
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'capture_refused_by_database' }, key);
      return refreshed(deps, bookingId, passengers, [], 'Capture was refused by the database. Nothing was sent to the provider.');
    }
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'capture_request_unknown' }, key);
    return refreshed(deps, bookingId, passengers, [], CAPTURE_UNKNOWN);
  }

  // Step 2 at the provider. Any error here is unknown: the provider may have acted before the error.
  try {
    await deps.payments.capture(payment.providerReference, money(payment.amountMinor, payment.currency as Currency), key);
  } catch {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'capture_unknown' }, key);
    return refreshed(deps, bookingId, passengers, [], CAPTURE_UNKNOWN);
  }

  // Step 3: the provider's own status confirms the result. Only that confirms capture.
  const resolution = await resolveCapture(deps, payment, nowUtc);
  if (resolution.kind === 'captured') {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'succeeded', resultRef: payment.id }, key);
    await deps.bookings.transition(bookingId, 'captured', 'payment_captured_after_verification', null, nowUtc);
    return refreshed(deps, bookingId, passengers);
  }
  if (resolution.kind === 'declined') {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'capture_declined' }, key);
    return refreshed(deps, bookingId, passengers, [], 'The provider did not take the capture. The authorisation is still in place.');
  }
  await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: resolution.code }, key);
  return refreshed(deps, bookingId, passengers, [], CAPTURE_UNKNOWN);
}

// Resolves a capture whose outcome the ledger holds as unknown. It asks the provider and records only what it shows.
// It never sends the capture again.
export async function reconcileCapture(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'payment.capture');
  const booking = await bookingOf(deps, bookingId);
  const payment = await livePaymentOf(deps, booking);
  // 'authorised' is included: an ambiguous request may have recorded nothing, and then the provider decides.
  if (!payment || (payment.status !== 'capture_requested' && payment.status !== 'authorised')) return viewOf(booking, passengers, payment);
  const key = captureKey(payment);
  let operation = await deps.ledger.byKey('payment.capture_request', key);
  if (!operation) return viewOf(booking, passengers, payment);
  // An attempt whose holder stopped (its lease lapsed while still in progress) is lapsed to unknown here. Asking the ledger to
  // begin again with the same key never takes over an external operation, so nothing is sent by this call (D1).
  if (operation.status === 'in_progress') {
    operation = await lapseAbandoned(deps, 'payment.capture_request', key, payment.id, captureFingerprint(payment));
    if (!operation) return refreshed(deps, bookingId, passengers, [], 'The capture attempt is still in progress. Nothing is sent.');
  }
  if (operation.status !== 'unknown') return viewOf(booking, passengers, payment);

  const resolution = await resolveCapture(deps, payment, nowUtc);
  if (resolution.kind === 'unknown') {
    return refreshed(deps, bookingId, passengers, [], CAPTURE_UNKNOWN);
  }
  const evidenceRef = `provider-status:${payment.providerReference}:${resolution.kind}`;
  const outcome = resolution.kind === 'captured'
    ? { outcome: 'succeeded' as const, resultRef: payment.id, evidenceRef }
    : { outcome: 'failed_retryable' as const, failureCode: 'capture_declined', evidenceRef };
  const reconciled = await deps.ledger.reconcile(operation.id, outcome, 'reconciliation:fulfilment', key);
  if (reconciled !== 'reconciled') return refreshed(deps, bookingId, passengers, [], 'The ledger refused the reconciliation.');
  if (resolution.kind === 'captured') {
    await deps.bookings.transition(bookingId, 'captured', 'payment_captured_after_verification', null, nowUtc);
  }
  return refreshed(deps, bookingId, passengers);
}

// ---- Cancellation, refund and release -----------------------------------------------------------------------------

// Cancellation: cancel with the supplier, then refund the customer if money was captured, or release the authorisation
// if it was not. Every step resumes from the database after a restart.
export async function cancelBooking(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'fulfilment.cancel');
  // Owner gate, as for ticketing: no supplier cancellation in production until approved.
  if (deps.supplier.mode === 'production' && deps.productionEnabled !== true) {
    return refreshed(deps, bookingId, passengers, [], 'Production cancellation is disabled.');
  }
  let booking = await bookingOf(deps, bookingId);
  if (booking.status === 'cancelled' || booking.status === 'refund_pending' || booking.status === 'refunded') {
    return settleAfterCancel(deps, booking, passengers, nowUtc);
  }
  if (booking.status !== 'cancellation_pending') {
    if (!CANCELLABLE.includes(booking.status) || !booking.orderId) throw new RangeError(`Cannot cancel a booking in ${booking.status}`);
    await deps.bookings.transition(bookingId, 'cancellation_pending', 'cancellation_requested', null, nowUtc);
    booking = await bookingOf(deps, bookingId);
  }
  if (!booking.orderId) throw new RangeError('A booking in cancellation has no supplier order');
  if (!deps.supplier.cancelOrder) return refreshed(deps, bookingId, passengers); // stays pending: a person must act

  const key = `booking:${bookingId}:supplier_cancel:1`;
  const owner = randomUUID();
  const begun = await deps.ledger.begin({
    operationType: 'supplier.cancel',
    idempotencyKey: key,
    subjectRef: bookingId,
    fingerprint: requestFingerprint({ bookingId, orderId: booking.orderId }),
    actorLabel: 'backend:fulfilment',
    correlationId: key,
    owner,
    leaseSeconds: leaseSeconds(deps),
  });
  if (begun.decision === 'started') {
    try {
      await deps.supplier.cancelOrder(booking.orderId, key);
    } catch {
      // Unknown: the cancel may have been accepted. Stay in cancellation_pending and never resend on a guess.
      await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'cancel_unknown' }, key);
      return refreshed(deps, bookingId, passengers, [], 'The cancellation outcome is unknown. Nothing is sent again. No supplier reconciliation path is implemented yet.');
    }
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'succeeded', resultRef: booking.orderId }, key);
  } else if (begun.decision !== 'already_succeeded') {
    return refreshed(deps, bookingId, passengers, [], `Cancellation not sent: the operation ledger reports ${begun.decision}.`);
  }
  await deps.bookings.transition(bookingId, 'cancelled', 'supplier_cancelled', null, nowUtc);
  return settleAfterCancel(deps, await bookingOf(deps, bookingId), passengers, nowUtc);
}

// After the supplier cancellation: refund a captured payment, or release an authorisation. Safe to call again.
async function settleAfterCancel(
  deps: FulfilmentDeps,
  booking: BookingRecord,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  const payment = await livePaymentOf(deps, booking);
  if (payment?.status === 'authorised') {
    await releasePayment(deps, payment, nowUtc);
    return refreshed(deps, booking.id, passengers);
  }
  if (payment && (payment.status === 'captured' || payment.status === 'refund_pending')) {
    return refundPayment(deps, booking, payment, passengers, nowUtc);
  }
  return refreshed(deps, booking.id, passengers);
}

async function refundPayment(
  deps: FulfilmentDeps,
  booking: BookingRecord,
  payment: PaymentRow,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  if (!deps.payments.refund) return refreshed(deps, booking.id, passengers, [], 'Provider refunds are not available. Nothing is sent.');
  if (deps.payments.mode === 'production' && deps.productionEnabled !== true) {
    return refreshed(deps, booking.id, passengers, [], 'Production refunds are disabled. Nothing is sent.');
  }
  const key = `${payment.reference}:refund:${payment.capturedMinor}`;
  const owner = randomUUID();
  const begun = await deps.ledger.begin({
    operationType: 'payment.refund',
    idempotencyKey: key,
    subjectRef: payment.id,
    fingerprint: requestFingerprint({ paymentId: payment.id, amountMinor: payment.capturedMinor, currency: payment.currency }),
    actorLabel: 'backend:fulfilment',
    correlationId: key,
    owner,
    leaseSeconds: leaseSeconds(deps),
  });
  if (begun.decision === 'already_succeeded') {
    if (booking.status === 'refund_pending') await deps.bookings.transition(booking.id, 'refunded', 'refund_completed', null, nowUtc);
    return refreshed(deps, booking.id, passengers);
  }
  if (begun.decision !== 'started') {
    return refreshed(deps, booking.id, passengers, [], `Refund not sent: the operation ledger reports ${begun.decision}. Nothing is sent again. No refund reconciliation path is implemented yet.`);
  }

  try {
    if (payment.status === 'captured') await deps.paymentAuthority.requestRefund(payment.id, 'fulfilment-cancel');
  } catch {
    // Refused before the provider was called, so nothing was sent and one new attempt is allowed.
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'failed_retryable', failureCode: 'refund_request_refused' }, key);
    return refreshed(deps, booking.id, passengers, [], 'The refund request was refused by the database. Nothing was sent to the provider.');
  }
  if (booking.status === 'cancelled') await deps.bookings.transition(booking.id, 'refund_pending', 'refund_requested', null, nowUtc);

  try {
    await deps.payments.refund(payment.providerReference, money(payment.capturedMinor, payment.currency as Currency), key);
  } catch {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'refund_unknown' }, key);
    return refreshed(deps, booking.id, passengers, [], 'The refund outcome is unknown. Nothing is sent again. No refund reconciliation path is implemented yet.');
  }
  let truth: ProviderStatus;
  try {
    truth = await deps.payments.getStatus(payment.providerReference);
  } catch {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'refund_status_unreadable' }, key);
    return refreshed(deps, booking.id, passengers, [], 'The refund result could not be read. Nothing is sent again. No refund reconciliation path is implemented yet.');
  }
  if (truth.state !== 'refunded' || truth.amount.amountMinor !== payment.capturedMinor || truth.amount.currency !== payment.currency) {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'refund_unexpected' }, key);
    return refreshed(deps, booking.id, passengers, [], `The provider reports ${truth.state}, not a refund. Nothing is sent again. No refund reconciliation path is implemented yet.`);
  }
  await deps.paymentAuthority.confirmRefund(payment.id, payment.capturedMinor, payment.currency, 'fulfilment-refund');
  await deps.ledger.complete(begun.operationId, owner, { outcome: 'succeeded', resultRef: payment.id }, key);
  await deps.bookings.transition(booking.id, 'refunded', 'refund_completed', null, nowUtc);
  return refreshed(deps, booking.id, passengers);
}

// Releases an authorisation at the provider, then records the provider's answer. Returns what happened.
async function releasePayment(deps: FulfilmentDeps, payment: PaymentRow, nowUtc: string): Promise<'released' | 'blocked' | 'unknown'> {
  if (!deps.payments.release) return 'blocked';
  const key = releaseKey(payment);
  // A release that is unknown, in progress, or reported as not applied is not sent again here. Only a provider with an approved
  // same-key retry may send it from failed_retryable, and none is approved (D4, and the release retry block).
  const prior = await deps.ledger.byKey('payment.release', key);
  if (prior && prior.status !== 'succeeded' && !(prior.status === 'failed_retryable' && retryPermitted(deps))) return 'blocked';
  const owner = randomUUID();
  const begun = await deps.ledger.begin({
    operationType: 'payment.release',
    idempotencyKey: key,
    subjectRef: payment.id,
    fingerprint: requestFingerprint({ paymentId: payment.id }),
    actorLabel: 'backend:fulfilment',
    correlationId: key,
    owner,
    leaseSeconds: leaseSeconds(deps),
  });
  if (begun.decision === 'already_succeeded') return 'released';
  if (begun.decision !== 'started') return 'blocked';
  let truth: ProviderStatus;
  try {
    truth = await deps.payments.release(payment.providerReference, key);
  } catch {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'release_unknown' }, key);
    return 'unknown';
  }
  if (truth.state !== 'released') {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'release_unexpected' }, key);
    return 'unknown';
  }
  const result = await deps.paymentAuthority.applyProviderEvent({
    provider: deps.payments.name,
    eventId: `release:${payment.id}:${nowUtc}`,
    eventType: 'release_confirmed',
    providerReference: payment.providerReference,
    providerState: 'released',
    amountMinor: null,
    currency: null,
    occurredAtUtc: nowUtc,
    verification: 'provider_lookup',
    payloadSha256: digest(truth),
  });
  if (result !== 'applied' && result !== 'no_change') {
    await deps.ledger.complete(begun.operationId, owner, { outcome: 'unknown', failureCode: 'release_event_not_applied' }, key);
    return 'unknown';
  }
  await deps.ledger.complete(begun.operationId, owner, { outcome: 'succeeded', resultRef: payment.id }, key);
  return 'released';
}

// Releases the authorisation, then moves the booking only if the provider confirmed the release. An unconfirmed release
// leaves the booking where it is (D4): an expiry or failure would otherwise claim an authorisation was released when it may
// still be live.
async function releaseThenMove(
  deps: FulfilmentDeps,
  bookingId: string,
  payment: PaymentRow,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
  to: FulfilmentStatus,
  event: string,
  supplierName: string | null,
  blockedReason: string | null,
): Promise<FulfilmentRecord> {
  const released = await releasePayment(deps, payment, nowUtc);
  if (released !== 'released') return refreshed(deps, bookingId, passengers, [], RELEASE_NOT_CONFIRMED);
  await deps.bookings.transition(bookingId, to, event, supplierName, nowUtc);
  return refreshed(deps, bookingId, passengers, [], blockedReason);
}

// The crash window (D4): the provider's release was confirmed and recorded on the payment, but the process stopped before the
// booking moved. The payment row is written only from a provider lookup, so its 'released' status is authoritative. The booking
// moves on with no provider call: to expired when the hold has lapsed, otherwise to failed. Returns undefined when this
// situation does not apply.
async function settleReleasedHold(
  deps: FulfilmentDeps,
  booking: BookingRecord,
  payment: PaymentRow | null,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord | undefined> {
  if (booking.status !== 'authorised' || !payment || payment.status !== 'released') return undefined;
  const holdLapsed = booking.holdExpiresAtUtc !== null && Date.parse(booking.holdExpiresAtUtc) <= Date.parse(nowUtc);
  await deps.bookings.transition(booking.id, holdLapsed ? 'expired' : 'failed', 'authorisation_released_after_unknown_release', null, nowUtc);
  return refreshed(deps, booking.id, passengers);
}

// Lapses an abandoned external attempt to unknown. Asking the ledger to begin again with the same key is the ledger's own
// rule: an external operation whose lease has expired becomes unknown, and it is never taken over. Nothing is sent here.
// Returns the row once it is unknown, or undefined while the attempt is still live.
async function lapseAbandoned(
  deps: FulfilmentDeps,
  operationType: OperationType,
  key: string,
  subjectRef: string,
  fingerprint: string,
): Promise<OperationRow | undefined> {
  const begun = await deps.ledger.begin({
    operationType,
    idempotencyKey: key,
    subjectRef,
    fingerprint,
    actorLabel: 'backend:fulfilment',
    correlationId: key,
    owner: randomUUID(),
    leaseSeconds: leaseSeconds(deps),
  });
  if (begun.decision !== 'needs_reconciliation') return undefined;
  return deps.ledger.byKey(operationType, key);
}

// Resolves a release whose outcome the ledger holds as unknown, or lapses an abandoned one. It reads the provider's status
// and records only what that shows. It never sends a release. A confirmed release moves the booking on: to expired when the
// hold has lapsed, otherwise to failed. A release the provider reports as not applied is recorded as failed_retryable, and
// it is not sent again (no approved same-key retry, see RETRY_APPROVED_PROVIDERS).
export async function reconcileRelease(
  deps: FulfilmentDeps,
  actor: Actor,
  bookingId: string,
  passengers: readonly HoldPassenger[],
  nowUtc: string,
): Promise<FulfilmentRecord> {
  authorise(actor, 'payment.release');
  const booking = await bookingOf(deps, bookingId);
  const payment = await livePaymentOf(deps, booking);
  const settled = await settleReleasedHold(deps, booking, payment, passengers, nowUtc);
  if (settled) return settled;
  if (!payment || payment.status !== 'authorised') return viewOf(booking, passengers, payment);
  const key = releaseKey(payment);
  let operation = await deps.ledger.byKey('payment.release', key);
  if (!operation) return viewOf(booking, passengers, payment);
  if (operation.status === 'in_progress') {
    operation = await lapseAbandoned(deps, 'payment.release', key, payment.id, requestFingerprint({ paymentId: payment.id }));
    if (!operation) return refreshed(deps, bookingId, passengers, [], 'The release attempt is still in progress. Nothing is sent.');
  }
  // 'succeeded' with the payment still authorised means the ledger was closed before the provider event was recorded. That
  // step is repeated here from the provider's status.
  if (operation.status !== 'unknown' && operation.status !== 'succeeded') return viewOf(booking, passengers, payment);

  let truth: ProviderStatus;
  try {
    truth = await deps.payments.getStatus(payment.providerReference);
  } catch {
    return refreshed(deps, bookingId, passengers, [], RELEASE_UNKNOWN);
  }
  const sameAmount = truth.amount.amountMinor === payment.amountMinor && truth.amount.currency === payment.currency;

  if (truth.state === 'authorised' && sameAmount && operation.status === 'unknown') {
    const reconciled = await deps.ledger.reconcile(operation.id, {
      outcome: 'failed_retryable', failureCode: 'release_not_applied', evidenceRef: `provider-status:${payment.providerReference}:authorised`,
    }, 'reconciliation:fulfilment', key);
    if (reconciled !== 'reconciled') return refreshed(deps, bookingId, passengers, [], 'The ledger refused the reconciliation.');
    return refreshed(deps, bookingId, passengers, [], RELEASE_RETRY_BLOCKED);
  }
  if (truth.state !== 'released' || !sameAmount) return refreshed(deps, bookingId, passengers, [], RELEASE_UNKNOWN);

  if (operation.status === 'unknown') {
    const reconciled = await deps.ledger.reconcile(operation.id, {
      outcome: 'succeeded', resultRef: payment.id, evidenceRef: `provider-status:${payment.providerReference}:released`,
    }, 'reconciliation:fulfilment', key);
    if (reconciled !== 'reconciled') return refreshed(deps, bookingId, passengers, [], 'The ledger refused the reconciliation.');
  }
  const applied = await deps.paymentAuthority.applyProviderEvent({
    provider: deps.payments.name,
    eventId: `release:${payment.id}:${nowUtc}`,
    eventType: 'release_confirmed',
    providerReference: payment.providerReference,
    providerState: 'released',
    amountMinor: null,
    currency: null,
    occurredAtUtc: nowUtc,
    verification: 'provider_lookup',
    payloadSha256: digest(truth),
  });
  if (applied !== 'applied' && applied !== 'no_change') return refreshed(deps, bookingId, passengers, [], RELEASE_UNKNOWN);

  const holdLapsed = booking.holdExpiresAtUtc !== null && Date.parse(booking.holdExpiresAtUtc) <= Date.parse(nowUtc);
  if (booking.status === 'authorised') {
    await deps.bookings.transition(bookingId, holdLapsed ? 'expired' : 'failed', 'authorisation_released_after_unknown_release', null, nowUtc);
  }
  return refreshed(deps, bookingId, passengers);
}
