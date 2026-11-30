// TEST DOUBLES for the database authorities (Phase 19.3, docs/27). They apply the same rules as the database functions:
// the core booking transition table, the payment transition table, a write-once supplier order id, and ticket coverage
// that holds only passenger indexes. They exist so the orchestrator's logic runs fast in the unit suite.
//
// They are NOT production code. Production imports PostgresBookingAuthority and PostgresPaymentAuthority only, and the
// composition root test enforces that. The PostgreSQL integration tests run the same flows against the real database,
// which is the proof that these doubles and the database agree.

import { canTransition as canBooking } from '../../../core/src/booking-lifecycle.ts';
import { canTransition as canPayment } from '../../../payments/src/state.ts';
import { PaymentRefusedError, type PaymentAuthority, type PaymentRow, type ProviderEventInput, type ProviderEventResult, type StartInput } from '../../../payments/src/authority.ts';
import type { BookingAuthority, BookingRecord, TicketCoverage } from '../../src/booking-authority.ts';
import type { HistoryEntry } from '../../src/record.ts';
import type { FulfilmentStatus } from '../../src/status.ts';
import type { Offer } from '../../../flights/src/supplier.ts';

export interface SeedBooking {
  readonly id: string;
  readonly status: FulfilmentStatus;
  readonly offer: Offer;
  readonly holdExpiresAtUtc: string;
  readonly displayAmountMinor: number;
  readonly displayCurrency: string;
  readonly livePaymentId?: string | null;
}

export class MemoryBookingAuthority implements BookingAuthority {
  private readonly rows = new Map<string, BookingRecord>();
  private readonly log = new Map<string, HistoryEntry[]>();

  seed(seed: SeedBooking): void {
    const row: BookingRecord = {
      id: seed.id,
      status: seed.status,
      statusReason: 'seeded',
      supplierName: null,
      ticketingPartner: null,
      orderId: null,
      bookingReference: null,
      ticketCoverage: [],
      offer: seed.offer,
      holdExpiresAtUtc: seed.holdExpiresAtUtc,
      livePaymentId: seed.livePaymentId ?? null,
      displayAmountMinor: seed.displayAmountMinor,
      displayCurrency: seed.displayCurrency,
    };
    this.rows.set(seed.id, row);
    this.log.set(seed.id, [{ at: '', bookingId: seed.id, from: null, to: seed.status, event: 'seeded' }]);
  }

  // Test helper: the offer is replaced only by a test that needs a different offer.
  replaceOffer(bookingId: string, offer: Offer): void {
    this.rows.set(bookingId, { ...this.must(bookingId), offer });
  }

  // Test helper: a synchronous read for assertions.
  get(bookingId: string): BookingRecord | undefined {
    return this.rows.get(bookingId);
  }

  async load(bookingId: string): Promise<BookingRecord | null> {
    const row = this.rows.get(bookingId);
    return row ? { ...row, ticketCoverage: [...row.ticketCoverage] } : null;
  }

  async setTerms(bookingId: string, offer: Offer, holdExpiresAtUtc: string): Promise<void> {
    this.rows.set(bookingId, { ...this.must(bookingId), offer, holdExpiresAtUtc });
  }

  async transition(bookingId: string, to: FulfilmentStatus, event: string, supplierName: string | null, atUtc: string): Promise<FulfilmentStatus> {
    const row = this.must(bookingId);
    if (row.status === to) return to;
    if (!canBooking(row.status, to)) throw new RangeError(`Illegal booking transition ${row.status} -> ${to}`);
    this.rows.set(bookingId, {
      ...row,
      status: to,
      statusReason: event,
      ticketingPartner: to === 'partner_ordered' ? (row.ticketingPartner ?? supplierName) : row.ticketingPartner,
    });
    this.log.get(bookingId)!.push({ at: atUtc, bookingId, from: row.status, to, event });
    return to;
  }

  async recordOrder(bookingId: string, orderId: string, bookingReference: string | null, coverage: readonly TicketCoverage[]): Promise<void> {
    const row = this.must(bookingId);
    if (row.orderId !== null && row.orderId !== orderId) throw new RangeError('A different supplier order is already recorded for this booking');
    this.rows.set(bookingId, {
      ...row,
      orderId,
      bookingReference: bookingReference ?? row.bookingReference,
      ticketCoverage: [...coverage],
    });
  }

  async setCoverage(bookingId: string, coverage: readonly TicketCoverage[]): Promise<void> {
    this.rows.set(bookingId, { ...this.must(bookingId), ticketCoverage: [...coverage] });
  }

  async history(bookingId: string): Promise<readonly HistoryEntry[]> {
    return [...(this.log.get(bookingId) ?? [])];
  }

  private must(bookingId: string): BookingRecord {
    const row = this.rows.get(bookingId);
    if (!row) throw new RangeError('Unknown booking');
    return row;
  }
}

// Simplified provider-event rules, matching apply_payment_provider_event for the states the orchestrator uses.
export class MemoryPaymentAuthority implements PaymentAuthority {
  private readonly rows = new Map<string, PaymentRow>();
  private readonly seenEvents = new Set<string>();
  private readonly lastOccurred = new Map<string, string>();

  private readonly bookings: MemoryBookingAuthority;

  constructor(bookings: MemoryBookingAuthority) {
    this.bookings = bookings;
  }

  seed(row: PaymentRow): void {
    this.rows.set(row.id, row);
  }

  get(paymentId: string): PaymentRow | undefined {
    return this.rows.get(paymentId);
  }

  async start(_input: StartInput): Promise<string> {
    throw new Error('the memory payment authority is seeded by tests, not started');
  }

  async bindProviderReference(paymentId: string, providerReference: string): Promise<void> {
    this.rows.set(paymentId, { ...this.must(paymentId), providerReference });
  }

  async load(paymentId: string): Promise<PaymentRow | null> {
    const row = this.rows.get(paymentId);
    return row ? { ...row } : null;
  }

  async findByReference(reference: string): Promise<PaymentRow | null> {
    for (const row of this.rows.values()) if (row.reference === reference) return { ...row };
    return null;
  }

  async applyProviderEvent(input: ProviderEventInput): Promise<ProviderEventResult> {
    const row = [...this.rows.values()].find((r) => r.provider === input.provider && r.providerReference === input.providerReference);
    if (!row) return 'rejected';
    if (this.seenEvents.has(`${input.provider}|${input.eventId}`)) return 'duplicate';
    const last = this.lastOccurred.get(row.id);
    if (last !== undefined && input.occurredAtUtc < last) return 'rejected';
    if (input.verification === 'none') return 'rejected';

    let target: PaymentRow['status'] | null;
    switch (input.providerState) {
      case 'authorised': target = 'authorised'; break;
      case 'captured': target = 'captured'; break;
      case 'failed': target = 'failed'; break;
      case 'released': target = 'released'; break;
      case 'other': target = 'review_required'; break;
      case 'pending': return 'no_change';
      default: return 'rejected';
    }
    let result: ProviderEventResult = 'applied';
    if ((input.providerState === 'authorised' || input.providerState === 'captured')
      && (input.amountMinor !== row.amountMinor || input.currency !== row.currency)) {
      target = 'review_required';
      result = 'review_required';
    } else if (row.status === target) {
      return 'no_change';
    } else if (target === 'captured' && row.status !== 'capture_requested') {
      target = 'review_required';
      result = 'review_required';
    } else if (target !== 'review_required' && !canPayment(row.status as never, target as never)) {
      return 'rejected';
    }
    this.seenEvents.add(`${input.provider}|${input.eventId}`);
    this.lastOccurred.set(row.id, input.occurredAtUtc);
    this.rows.set(row.id, {
      ...row,
      status: target!,
      capturedMinor: target === 'captured' ? row.amountMinor : row.capturedMinor,
    });
    return result;
  }

  // Refusals raise PaymentRefusedError, as the database's check_violation does, and change nothing.
  async requestCapture(paymentId: string): Promise<void> {
    const row = this.must(paymentId);
    const booking = this.bookings.get(row.bookingId);
    if (booking?.status !== 'verified') throw new PaymentRefusedError('Capture is requested only after every ticket is independently verified');
    if (row.status !== 'authorised') throw new PaymentRefusedError('Only an authorised payment can be sent for capture');
    this.rows.set(paymentId, { ...row, status: 'capture_requested' });
  }

  async requestRefund(paymentId: string): Promise<void> {
    const row = this.must(paymentId);
    const booking = this.bookings.get(row.bookingId);
    if (booking?.status !== 'cancelled' && booking?.status !== 'refund_pending') {
      throw new RangeError('A refund is requested only for a cancelled booking');
    }
    if (row.status === 'refund_pending') return;
    if (row.status !== 'captured') throw new RangeError('Only a captured payment can be refunded');
    this.rows.set(paymentId, { ...row, status: 'refund_pending' });
  }

  async confirmRefund(paymentId: string, amountMinor: number, currency: string): Promise<'applied' | 'no_change'> {
    const row = this.must(paymentId);
    if (row.status === 'refunded') return 'no_change';
    if (row.status !== 'refund_pending') throw new RangeError('A refund is confirmed only for a payment whose refund was requested');
    if (amountMinor !== row.capturedMinor || currency !== row.currency) throw new RangeError('The provider refund does not match the captured amount and currency');
    this.rows.set(paymentId, { ...row, status: 'refunded', refundedMinor: row.capturedMinor });
    return 'applied';
  }

  private must(paymentId: string): PaymentRow {
    const row = this.rows.get(paymentId);
    if (!row) throw new RangeError('Unknown payment');
    return row;
  }
}
