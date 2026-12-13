// The flight persistence boundary. Each method calls one database function. Ownership, idempotency, hold expiry and
// passenger counts are enforced in the database; this module only builds the statements, parses the JSON answers and maps
// the database's refusal codes to outcomes the HTTP layer can state plainly.

import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { lit, litCurrency, litInt, litJson, litUuid } from './sql.ts';
import { runJsonStatement } from './json-store.ts';

// Refusals are raised as StoreRefusalError (json-store.ts). The name is kept here for readers of the flight code.
export { StoreRefusalError as FlightRefusal } from './json-store.ts';

export interface QuoteCreated {
  readonly quoteId: string;
  readonly expiresAtUtc: string | null; // null on a replay, which reads the stored quote
  readonly replayed: boolean;
}

export interface BookingCreated {
  readonly bookingId: string;
  readonly holdExpiresAtUtc: string | null;
  readonly replayed: boolean;
}

export interface SealedPassengerRow {
  readonly position: number;
  readonly type: 'adult' | 'child' | 'infant';
  readonly firstNameSealed: string;
  readonly lastNameSealed: string;
  readonly dateOfBirthSealed: string;
}

export interface TripRow {
  readonly id: string;
  readonly status: string;
  readonly statusReason: string | null;
  readonly quotedAtUtc: string | null;
  readonly holdExpiresAtUtc: string | null;
  readonly currency: string;
  readonly amountMinor: number;
  readonly offer: unknown;
  readonly createdAtUtc: string;
  readonly passengers: readonly SealedPassengerRow[];
}

export interface QuoteRow {
  readonly quoteId: string;
  readonly status: 'held' | 'booked' | 'expired';
  readonly expiresAtUtc: string;
  readonly currency: string;
  readonly amountMinor: number;
  readonly breakdown: unknown;
  readonly passengerMix: { readonly adults: number; readonly children: number; readonly infants: number };
  readonly cabin: string;
  readonly offer: { readonly offer: unknown; readonly source: { readonly name: string; readonly mode: string } };
  readonly bookingId: string | null;
}

export interface ExpireResult {
  readonly holdsExpired: number;
  readonly bookingsExpired: number;
}

export class FlightStore {
  readonly #sql: SqlExecutor;
  constructor(sql: SqlExecutor) {
    this.#sql = sql;
  }

  #json(statement: string): Promise<unknown> {
    return runJsonStatement(this.#sql, statement);
  }

  async createQuote(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    offerRef: string;
    offerSnapshot: unknown;
    currency: string;
    amountMinor: number;
    breakdown: unknown;
    passengerMix: unknown;
    cabin: string;
  }): Promise<QuoteCreated> {
    const result = (await this.#json(
      `public.app_flight_quote_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${lit(args.offerRef)}, ${litJson(args.offerSnapshot)}, ${litCurrency(args.currency)}, ${litInt(args.amountMinor)}, ` +
        `${litJson(args.breakdown)}, ${litJson(args.passengerMix)}, ${lit(args.cabin)})`,
    )) as { quoteId: string; expiresAtUtc?: string; replayed: boolean };
    return {
      quoteId: result.quoteId,
      expiresAtUtc: result.expiresAtUtc ?? null,
      replayed: result.replayed,
    };
  }

  async quote(user: string, quoteId: string): Promise<QuoteRow | null> {
    return (await this.#json(`public.app_flight_quote_get(${litUuid(user)}, ${litUuid(quoteId)})`)) as QuoteRow | null;
  }

  async createBooking(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    bookingId: string;
    quoteId: string;
    passengers: readonly SealedPassengerRow[];
  }): Promise<BookingCreated> {
    const result = (await this.#json(
      `public.app_flight_booking_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${litUuid(args.bookingId)}, ${litUuid(args.quoteId)}, ${litJson(args.passengers)})`,
    )) as { bookingId: string; holdExpiresAtUtc?: string; replayed: boolean };
    return {
      bookingId: result.bookingId,
      holdExpiresAtUtc: result.holdExpiresAtUtc ?? null,
      replayed: result.replayed,
    };
  }

  async trips(user: string): Promise<TripRow[]> {
    return ((await this.#json(`public.app_flight_trips(${litUuid(user)})`)) ?? []) as TripRow[];
  }

  async trip(user: string, bookingId: string): Promise<TripRow | null> {
    return (await this.#json(`public.app_flight_trip(${litUuid(user)}, ${litUuid(bookingId)})`)) as TripRow | null;
  }

  async cancel(user: string, bookingId: string): Promise<{ bookingId: string; status: string; changed: boolean }> {
    return (await this.#json(`public.app_flight_booking_cancel(${litUuid(user)}, ${litUuid(bookingId)})`)) as {
      bookingId: string;
      status: string;
      changed: boolean;
    };
  }

  async expire(limit: number): Promise<ExpireResult> {
    return (await this.#json(`public.app_flight_expire(${litInt(limit)})`)) as ExpireResult;
  }
}
