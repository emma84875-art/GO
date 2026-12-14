// The car rental persistence boundary. Each method calls one database function (supabase/migrations/20261217000300_car_rentals.sql).
// Availability, policy, pricing, ownership, idempotency and holds are decided in the database. This module builds the
// statements and parses the answers. Driver details arrive here already sealed (PassengerVault); plaintext never does.

import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { lit, litInt, litJson, litUuid } from './sql.ts';
import { runJsonStatement } from './json-store.ts';

export interface SealedDriverRow {
  readonly position: number;
  readonly role: 'lead' | 'additional';
  readonly facts: {
    readonly ageAtPickup: number;
    readonly licenceMonthsAtPickup: number;
    readonly licenceCountry: string;
    readonly licenceValidOnReturn: boolean;
  };
  readonly sealed: {
    readonly firstNameSealed: string;
    readonly lastNameSealed: string;
    readonly dateOfBirthSealed: string;
    readonly licenceNumberSealed: string;
    readonly licenceIssuedSealed: string;
    readonly licenceExpiresSealed: string;
  };
}

export interface CarCatalogueRow {
  readonly locations: unknown[];
  readonly models: unknown[];
  readonly fleet: Array<{ locationId: string; modelId: string; units: number }>;
  readonly policies: unknown[];
  readonly providers: unknown[];
}

export interface CarQuoteRow {
  readonly quoteId: string;
  readonly status: 'held' | 'booked' | 'expired';
  readonly expiresAtUtc: string;
  readonly currency: string;
  readonly amountMinor: number;
  readonly breakdown: ReadonlyArray<{ code: string; label: string; amountMinor: number }>;
  readonly rental: {
    locationId: string;
    returnLocationId: string;
    modelId: string;
    vehicleClass: string;
    pickupAtUtc: string;
    pickupTimeZone: string;
    returnTimeZone: string;
    returnAtUtc: string;
    billableDays: number;
    includeFullCover: boolean;
    oneWay: boolean;
    youngDriverCount: number;
    driverCount: number;
  };
  readonly offer: unknown;
  readonly bookingId: string | null;
}

export interface CarTripRow {
  readonly id: string;
  readonly productType: 'car_rental';
  readonly status: string;
  readonly statusReason: string | null;
  readonly quotedAtUtc: string | null;
  readonly holdExpiresAtUtc: string | null;
  readonly currency: string;
  readonly amountMinor: number;
  readonly offer: unknown;
  readonly createdAtUtc: string;
  readonly rental: {
    locationId: string;
    pickupLocation: string;
    returnLocationId: string;
    returnLocation: string;
    modelId: string;
    modelName: string;
    vehicleClass: string;
    pickupAtUtc: string;
    pickupTimeZone: string;
    returnTimeZone: string;
    returnAtUtc: string;
    billableDays: number;
    includeFullCover: boolean;
    oneWay: boolean;
    youngDriverCount: number;
  };
  readonly breakdown: ReadonlyArray<{ code: string; label: string; amountMinor: number }>;
  readonly driverCount: number;
  readonly leadDriver: { firstNameSealed: string; lastNameSealed: string } | null;
}

export class CarRentalStore {
  readonly #sql: SqlExecutor;
  constructor(sql: SqlExecutor) {
    this.#sql = sql;
  }

  #json(statement: string): Promise<unknown> {
    return runJsonStatement(this.#sql, statement);
  }

  async catalogue(): Promise<CarCatalogueRow> {
    return (await this.#json('public.app_car_catalogue()')) as CarCatalogueRow;
  }

  // Free vehicles of every stocked model at a branch for a local pickup and return.
  async availability(location: string, pickupDate: string, pickupTime: string, returnDate: string, returnTime: string): Promise<Array<{ modelId: string; units: number; free: number }>> {
    const rows = await this.#json(
      `public.app_car_availability(${lit(location)}, ${lit(pickupDate)}::date, ${lit(pickupTime)}::time, ${lit(returnDate)}::date, ${lit(returnTime)}::time)`,
    );
    return (rows ?? []) as Array<{ modelId: string; units: number; free: number }>;
  }

  async createQuote(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    offerRef: string;
    offerSnapshot: unknown;
    location: string;
    returnLocation: string;
    model: string;
    pickupDate: string;
    pickupTime: string;
    returnDate: string;
    returnTime: string;
    fullCover: boolean;
    drivers: ReadonlyArray<{ role: 'lead' | 'additional'; ageAtPickup: number; licenceMonthsAtPickup: number; licenceCountry: string; licenceValidOnReturn: boolean }>;
  }): Promise<{ quoteId: string; expiresAtUtc: string | null; currency: string; amountMinor: number; replayed: boolean }> {
    const result = (await this.#json(
      `public.app_car_quote_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${lit(args.offerRef)}, ${litJson(args.offerSnapshot)}, ${lit(args.location)}, ${lit(args.returnLocation)}, ${lit(args.model)}, ` +
        `${lit(args.pickupDate)}::date, ${lit(args.pickupTime)}::time, ${lit(args.returnDate)}::date, ${lit(args.returnTime)}::time, ` +
        `${args.fullCover ? 'true' : 'false'}, ${litJson(args.drivers)})`,
    )) as { quoteId: string; expiresAtUtc?: string; currency?: string; amountMinor?: number; replayed: boolean };
    return {
      quoteId: result.quoteId,
      expiresAtUtc: result.expiresAtUtc ?? null,
      currency: result.currency ?? '',
      amountMinor: result.amountMinor ?? 0,
      replayed: result.replayed,
    };
  }

  async quote(user: string, quoteId: string): Promise<CarQuoteRow | null> {
    return (await this.#json(`public.app_car_quote_get(${litUuid(user)}, ${litUuid(quoteId)})`)) as CarQuoteRow | null;
  }

  async createBooking(args: {
    user: string;
    idempotencyKey: string;
    requestHash: string;
    bookingId: string;
    quoteId: string;
    drivers: readonly SealedDriverRow[];
  }): Promise<{ bookingId: string; holdExpiresAtUtc: string | null; replayed: boolean }> {
    const payload = args.drivers.map((driver) => ({
      role: driver.role,
      ageAtPickup: driver.facts.ageAtPickup,
      licenceMonthsAtPickup: driver.facts.licenceMonthsAtPickup,
      licenceCountry: driver.facts.licenceCountry,
      licenceValidOnReturn: driver.facts.licenceValidOnReturn,
      ...driver.sealed,
    }));
    const result = (await this.#json(
      `public.app_car_booking_create(${litUuid(args.user)}, ${lit(args.idempotencyKey)}, ${lit(args.requestHash)}, ` +
        `${litUuid(args.bookingId)}, ${litUuid(args.quoteId)}, ${litJson(payload)})`,
    )) as { bookingId: string; holdExpiresAtUtc?: string; replayed: boolean };
    return { bookingId: result.bookingId, holdExpiresAtUtc: result.holdExpiresAtUtc ?? null, replayed: result.replayed };
  }

  async trips(user: string): Promise<CarTripRow[]> {
    return ((await this.#json(`public.app_car_trips(${litUuid(user)})`)) ?? []) as CarTripRow[];
  }

  async trip(user: string, bookingId: string): Promise<CarTripRow | null> {
    return (await this.#json(`public.app_car_trip(${litUuid(user)}, ${litUuid(bookingId)})`)) as CarTripRow | null;
  }

  async cancel(user: string, bookingId: string): Promise<{ bookingId: string; status: string; changed: boolean }> {
    return (await this.#json(`public.app_car_booking_cancel(${litUuid(user)}, ${litUuid(bookingId)})`)) as {
      bookingId: string;
      status: string;
      changed: boolean;
    };
  }

  async expire(limit: number): Promise<{ holdsExpired: number; bookingsExpired: number }> {
    return (await this.#json(`public.app_car_expire(${litInt(limit)})`)) as { holdsExpired: number; bookingsExpired: number };
  }
}

