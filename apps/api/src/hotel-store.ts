// The hotel persistence boundary. Each method calls one database function (supabase/migrations/20261218000000_hotel_bookings.sql).
// Availability, ownership, idempotency, holds and the sold-out decision are enforced in the database; this module builds the
// statements, parses the answers and maps refusals (json-store.ts). Nothing here calls a hotel or a supplier.

import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { lit, litCurrency, litInt, litJson, litUuid } from './sql.ts';
import { runJsonStatement } from './json-store.ts';

export interface HotelStay {
  readonly checkIn: string;
  readonly checkOut: string;
  readonly nights: number;
  readonly rooms: number;
  readonly adults: number;
  readonly childAges: readonly number[];
}

export interface HotelQuoteRow {
  readonly quoteId: string;
  readonly status: 'held' | 'booked' | 'expired';
  readonly expiresAtUtc: string;
  readonly currency: string;
  readonly amountMinor: number;
  readonly breakdown: { readonly lines: readonly { readonly label: string; readonly amountMinor: number }[] };
  readonly stay: HotelStay & { readonly propertyId: string; readonly roomTypeId: string };
  readonly offer: { readonly source: { readonly name: string; readonly mode: string }; readonly offer: unknown };
  readonly bookingId: string | null;
}

export interface HotelTripRow {
  readonly id: string;
  readonly productType: 'hotel';
  readonly status: string;
  readonly statusReason: string | null;
  readonly quotedAtUtc: string | null;
  readonly holdExpiresAtUtc: string | null;
  readonly currency: string;
  readonly amountMinor: number;
  readonly offer: { readonly source: { readonly name: string; readonly mode: string }; readonly offer: unknown };
  readonly createdAtUtc: string;
  readonly stay: HotelStay & { readonly propertyId: string; readonly roomTypeId: string };
  readonly guest: { readonly firstNameSealed: string; readonly lastNameSealed: string } | null;
}

export interface HotelExpireResult {
  readonly holdsExpired: number;
  readonly bookingsExpired: number;
}

export class HotelStore {
  readonly #sql: SqlExecutor;
  constructor(sql: SqlExecutor) {
    this.#sql = sql;
  }

  #json(statement: string): Promise<unknown> {
    return runJsonStatement(this.#sql, statement);
  }

  // Rooms of one room type free for every night of the stay: the lowest count on any night.
  async availability(propertyId: string, roomTypeId: string, checkIn: string, checkOut: string): Promise<number> {
    const free = await this.#json(
      `public.app_hotel_availability(${lit(propertyId)}, ${lit(roomTypeId)}, ${lit(checkIn)}::date, ${lit(checkOut)}::date)`,
    );
    return typeof free === 'number' ? free : 0;
  }

  async createQuote(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    offerRef: string;
    offerSnapshot: unknown;
    propertyId: string;
    roomTypeId: string;
    checkIn: string;
    checkOut: string;
    rooms: number;
    adults: number;
    childAges: readonly number[];
    currency: string;
    amountMinor: number;
    breakdown: unknown;
  }): Promise<{ quoteId: string; expiresAtUtc: string | null; replayed: boolean }> {
    const result = (await this.#json(
      `public.app_hotel_quote_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${lit(args.offerRef)}, ${litJson(args.offerSnapshot)}, ${lit(args.propertyId)}, ${lit(args.roomTypeId)}, ` +
        `${lit(args.checkIn)}::date, ${lit(args.checkOut)}::date, ${litInt(args.rooms)}, ${litInt(args.adults)}, ` +
        `${litJson([...args.childAges])}, ${litCurrency(args.currency)}, ${litInt(args.amountMinor)}, ${litJson(args.breakdown)})`,
    )) as { quoteId: string; expiresAtUtc?: string; replayed: boolean };
    return { quoteId: result.quoteId, expiresAtUtc: result.expiresAtUtc ?? null, replayed: result.replayed };
  }

  async quote(user: string, quoteId: string): Promise<HotelQuoteRow | null> {
    return (await this.#json(`public.app_hotel_quote_get(${litUuid(user)}, ${litUuid(quoteId)})`)) as HotelQuoteRow | null;
  }

  async createBooking(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    bookingId: string;
    quoteId: string;
    firstNameSealed: string;
    lastNameSealed: string;
  }): Promise<{ bookingId: string; holdExpiresAtUtc: string | null; replayed: boolean }> {
    const result = (await this.#json(
      `public.app_hotel_booking_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${litUuid(args.bookingId)}, ${litUuid(args.quoteId)}, ${lit(args.firstNameSealed)}, ${lit(args.lastNameSealed)})`,
    )) as { bookingId: string; holdExpiresAtUtc?: string; replayed: boolean };
    return { bookingId: result.bookingId, holdExpiresAtUtc: result.holdExpiresAtUtc ?? null, replayed: result.replayed };
  }

  async trips(user: string): Promise<HotelTripRow[]> {
    return ((await this.#json(`public.app_hotel_trips(${litUuid(user)})`)) ?? []) as HotelTripRow[];
  }

  async trip(user: string, bookingId: string): Promise<HotelTripRow | null> {
    return (await this.#json(`public.app_hotel_trip(${litUuid(user)}, ${litUuid(bookingId)})`)) as HotelTripRow | null;
  }

  async cancel(user: string, bookingId: string): Promise<{ bookingId: string; status: string; changed: boolean }> {
    return (await this.#json(`public.app_hotel_booking_cancel(${litUuid(user)}, ${litUuid(bookingId)})`)) as {
      bookingId: string;
      status: string;
      changed: boolean;
    };
  }

  async expire(limit: number): Promise<HotelExpireResult> {
    return (await this.#json(`public.app_hotel_expire(${litInt(limit)})`)) as HotelExpireResult;
  }
}
