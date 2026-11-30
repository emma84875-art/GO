// Booking authority (Phase 19.3, docs/27). The PostgreSQL bookings table is the only authoritative record of a booking's
// status, supplier order id, supplier booking reference, offer, hold expiry and ticket coverage. This module is the
// fulfilment path's only way to read or write them. It holds no booking state of its own.
//
// Passenger names, dates of birth and ticket numbers are never part of this interface. Ticket coverage is the list of
// passenger indexes that have an issued ticket. The database refuses any other ticket field.

import type { Offer } from '../../flights/src/supplier.ts';
import { sqlText } from '../../operations/src/postgres-ledger.ts';
import type { SqlExecutor } from '../../operations/src/sql-executor.ts';
import type { FulfilmentStatus } from './status.ts';
import type { HistoryEntry } from './record.ts';

export interface TicketCoverage {
  readonly passengerIndex: number;
  readonly issued: true;
}

export interface BookingRecord {
  readonly id: string;
  readonly status: FulfilmentStatus;
  readonly statusReason: string | null;
  readonly supplierName: string | null;
  readonly ticketingPartner: string | null;
  readonly orderId: string | null;
  readonly bookingReference: string | null;
  readonly ticketCoverage: readonly TicketCoverage[];
  readonly offer: Offer | null;
  readonly holdExpiresAtUtc: string | null;
  readonly livePaymentId: string | null;
  readonly displayAmountMinor: number;
  readonly displayCurrency: string;
}

export interface BookingAuthority {
  load(bookingId: string): Promise<BookingRecord | null>;
  setTerms(bookingId: string, offer: Offer, holdExpiresAtUtc: string, supplierName: string): Promise<void>;
  transition(bookingId: string, to: FulfilmentStatus, event: string, supplierName: string | null, atUtc: string): Promise<FulfilmentStatus>;
  recordOrder(bookingId: string, orderId: string, bookingReference: string | null, coverage: readonly TicketCoverage[]): Promise<void>;
  setCoverage(bookingId: string, coverage: readonly TicketCoverage[]): Promise<void>;
  history(bookingId: string): Promise<readonly HistoryEntry[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nullableText(value: string | null): string {
  return value === null ? 'null' : sqlText(value);
}

// Reads the JSON the database returns. A missing row is null.
function toRecord(json: string): BookingRecord | null {
  if (json.trim() === '') return null;
  const row = JSON.parse(json) as Record<string, unknown>;
  return {
    id: String(row.id),
    status: row.status as FulfilmentStatus,
    statusReason: (row.status_reason as string | null) ?? null,
    supplierName: (row.supplier_name as string | null) ?? null,
    ticketingPartner: (row.ticketing_partner as string | null) ?? null,
    orderId: (row.order_id as string | null) ?? null,
    bookingReference: (row.booking_reference as string | null) ?? null,
    ticketCoverage: (row.ticket_coverage as TicketCoverage[] | null) ?? [],
    offer: (row.offer as Offer | null) && Object.keys(row.offer as object).length > 0 ? (row.offer as Offer) : null,
    holdExpiresAtUtc: (row.hold_expires_at as string | null) ?? null,
    livePaymentId: (row.live_payment_id as string | null) ?? null,
    displayAmountMinor: Number(row.display_amount_minor),
    displayCurrency: String(row.display_currency).trim(),
  };
}

export class PostgresBookingAuthority implements BookingAuthority {
  readonly #sql: SqlExecutor;

  constructor(sql: SqlExecutor) {
    this.#sql = sql;
  }

  async load(bookingId: string): Promise<BookingRecord | null> {
    if (!UUID.test(bookingId)) return null;
    return toRecord(await this.#sql(`select public.app_booking_load(${sqlText(bookingId)}::uuid)::text;`));
  }

  async setTerms(bookingId: string, offer: Offer, holdExpiresAtUtc: string, supplierName: string): Promise<void> {
    requireUuid(bookingId);
    await this.#sql(
      `select public.app_booking_set_terms(${sqlText(bookingId)}::uuid, ${sqlText(JSON.stringify(offer))}::jsonb, ` +
      `${sqlText(holdExpiresAtUtc)}::timestamptz, ${sqlText(supplierName)});`,
    );
  }

  async transition(
    bookingId: string,
    to: FulfilmentStatus,
    event: string,
    supplierName: string | null,
    atUtc: string,
  ): Promise<FulfilmentStatus> {
    requireUuid(bookingId);
    const result = (await this.#sql(
      `select public.app_booking_transition(${sqlText(bookingId)}::uuid, ${sqlText(to)}, ${sqlText(event)}, ` +
      `${nullableText(supplierName)}, ${sqlText(atUtc)}::timestamptz);`,
    )).trim();
    return result as FulfilmentStatus;
  }

  async recordOrder(
    bookingId: string,
    orderId: string,
    bookingReference: string | null,
    coverage: readonly TicketCoverage[],
  ): Promise<void> {
    requireUuid(bookingId);
    await this.#sql(
      `select public.app_booking_record_order(${sqlText(bookingId)}::uuid, ${sqlText(orderId)}, ` +
      `${nullableText(bookingReference)}, ${sqlText(JSON.stringify(coverage))}::jsonb);`,
    );
  }

  async setCoverage(bookingId: string, coverage: readonly TicketCoverage[]): Promise<void> {
    requireUuid(bookingId);
    await this.#sql(`select public.app_booking_set_coverage(${sqlText(bookingId)}::uuid, ${sqlText(JSON.stringify(coverage))}::jsonb);`);
  }

  async history(bookingId: string): Promise<readonly HistoryEntry[]> {
    if (!UUID.test(bookingId)) return [];
    const rows = JSON.parse((await this.#sql(`select public.app_booking_history(${sqlText(bookingId)}::uuid)::text;`)).trim() || '[]') as
      { at: string; from: string | null; to: string; event: string }[];
    return rows.map((r) => ({ at: r.at, bookingId, from: (r.from as FulfilmentStatus | null) ?? null, to: r.to as FulfilmentStatus, event: r.event }));
  }
}

function requireUuid(id: string): void {
  if (!UUID.test(id)) throw new RangeError('booking id must be a uuid');
}
