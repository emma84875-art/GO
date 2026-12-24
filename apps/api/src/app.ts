// The GO API: flight quotes, flight bookings and trips for the signed-in customer. It reuses packages/http for the request
// pipeline, packages/auth for identity, packages/flights for search, validation and pricing, packages/products for the
// offer snapshot rules, and packages/app for passenger sealing. Every money and state decision is made by the database
// or by these modules; the browser supplies only search criteria, an offer id, passengers and an idempotency key.
//
// Hotel routes (search, property, quotes, bookings, cancellation) are in hotel-app.ts.
// Routes (all bodies JSON):
//   GET  /health                       200 { status: "ok" }
//   POST /api/dev/session              development only (GO_DEV_JOURNEY): 200 { accessToken, expiresAtUtc, ... }; else 404
//   POST /api/flights/quotes           bearer + Idempotency-Key. Body { search, offerId }. 201 new, 200 replay.
//   GET  /api/flights/quote?id=        bearer. The customer's quote, or 404.
//   POST /api/flights/bookings         bearer + Idempotency-Key. Body { quoteId, passengers }. 201 new, 200 replay.
//   GET  /api/trips                    bearer. The customer's bookings, newest first, without passenger names.
//   GET  /api/trip?id=                 bearer. One booking with passenger names, or 404.
//
// Nothing here calls a payment provider, a supplier booking endpoint or a ticketing service. A booking is a priced hold
// that the customer made in GO; it is not confirmed with an airline and no ticket exists.

import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { createServer, type Route, type RouteContext, type RouteResult } from '../../../packages/http/src/server.ts';
import { MockFlightSupplier } from '../../../packages/flights/src/adapters/mock.ts';
import { checkPassengers, quoteBreakdown, type PassengerDetailsInput } from '../../../packages/flights/src/quote.ts';
import { parseSearchInput } from '../../../packages/flights/src/search-input.ts';
import { runFlightSearch } from '../../../packages/flights/src/search-service.ts';
import { SupplierUnavailableError, journeysOf, type FlightSupplier, type Offer } from '../../../packages/flights/src/supplier.ts';
import { validateOfferSnapshot } from '../../../packages/products/src/offer-snapshot.ts';
import { PassengerVault, type SealedPassenger } from '../../../packages/app/src/passenger-vault.ts';
import { FieldCrypto } from '../../../packages/security/src/field-crypto.ts';
import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { authenticateCustomer } from './auth.ts';
import type { ApiConfig } from './config.ts';
import { DEV_CUSTOMER_EMAIL, DEV_SESSION_SECONDS, ensureDevCustomer, signDevToken } from './dev-session.ts';
import { FlightStore, type QuoteRow, type TripRow, type SealedPassengerRow } from './flight-store.ts';
import { HotelStore } from './hotel-store.ts';
import { CarRentalStore } from './car-rental-store.ts';
import { carRentalRoutes, carTripView } from './car-rental-app.ts';
import { hotelRoutes, hotelTripView } from './hotel-app.ts';
import { AirportStore } from './airport-store.ts';
import { airportRoutes } from './airport-app.ts';
import { refusalResponse } from './http-refusals.ts';
import { internalErrorLogger, stderrSink, type LogSink } from './error-log.ts';
import { localDate, todayInLagos } from './business-date.ts';

export { todayInLagos, localDate };

export const SESSION_PATH = '/api/dev/session';
export const QUOTES_PATH = '/api/flights/quotes';
export const QUOTE_PATH = '/api/flights/quote';
export const BOOKINGS_PATH = '/api/flights/bookings';
export const CANCEL_PATH = '/api/flights/bookings/cancel';
export const TRIPS_PATH = '/api/trips';
export const TRIP_PATH = '/api/trip';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ApiOptions {
  readonly config: ApiConfig;
  readonly sql: SqlExecutor;
  // Replaces the configured supplier. Tests use it; production never sets it.
  readonly supplier?: FlightSupplier;
  readonly now?: () => Date;
  // Receives one structured line per unexpected 5xx. Production writes to stderr; tests capture it.
  readonly log?: LogSink;
}

type Body = Record<string, unknown>;

// What a quote or booking stores as its offer: the offer as the server priced it, and where it came from.
interface OfferSnapshot {
  readonly source: { readonly name: string; readonly mode: string };
  readonly offer: Offer;
}

function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Canonical JSON: keys sorted at every depth, so the same request always produces the same text.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function createApiServer(options: ApiOptions): Server {
  const { config, sql } = options;
  const now = options.now ?? (() => new Date());
  const store = new FlightStore(sql);
  const hotelStore = new HotelStore(sql);
  const carStore = new CarRentalStore(sql);
  const airportStore = new AirportStore(sql);
  const vault = new PassengerVault(new FieldCrypto({ [config.fieldKey.keyId]: config.fieldKey.key }, config.fieldKey.keyId));
  const supplier: FlightSupplier | null =
    options.supplier ?? (config.flightSupplier === 'fixture' ? new MockFlightSupplier() : null);
  const tokenConfig = { hmacSecret: config.jwt.hmacSecret, issuer: config.jwt.issuer };

  // Keyed with the field key, so the stored digest cannot be checked against guesses without the key.
  const requestHash = (body: unknown): string =>
    createHmac('sha256', Buffer.from(config.fieldKey.key)).update(canonicalJson(body)).digest('hex');

  const json = (status: number, body: unknown): RouteResult => ({ status, body });
  const notFound = (): RouteResult => json(404, { status: 'not_found', message: 'We could not find that.' });
  const idempotencyKeyOf = (ctx: RouteContext): string | null =>
    ctx.idempotencyKey !== undefined && IDEMPOTENCY_KEY.test(ctx.idempotencyKey) ? ctx.idempotencyKey : null;

  async function authenticate(ctx: RouteContext): Promise<{ userId: string } | RouteResult> {
    const auth = await authenticateCustomer(ctx.bearerToken, tokenConfig, sql, now().toISOString());
    if (!auth.ok) return json(auth.status, { status: 'unauthorized', message: 'Sign in to continue.' });
    return { userId: auth.userId };
  }

  // The offer a customer sees, with the status computed from the database and the clock.
  function quoteView(row: QuoteRow, nowIso: string): Record<string, unknown> {
    const snapshot = row.offer as OfferSnapshot;
    const offer = snapshot.offer;
    const expired = row.status === 'expired' || (row.status === 'held' && Date.parse(row.expiresAtUtc) <= Date.parse(nowIso));
    const fixture = snapshot.source.mode === 'mock';
    return {
      id: row.quoteId,
      status: expired && row.status !== 'booked' ? 'expired' : row.status,
      expiresAtUtc: row.expiresAtUtc,
      currency: row.currency,
      amountMinor: row.amountMinor,
      breakdown: row.breakdown,
      passengerMix: row.passengerMix,
      cabin: row.cabin,
      itinerary: journeysOf(offer),
      fare: offer.fare ?? null,
      source: {
        mode: snapshot.source.mode,
        label: fixture ? 'Development fixture' : 'Live supplier',
        isFixture: fixture,
      },
      bookingId: row.bookingId,
    };
  }

  // The first traveller's departure date in the departure airport's zone. Used to read each traveller's age.
  function travelDateOf(offer: Offer): string {
    const first = journeysOf(offer)[0]?.[0];
    if (first === undefined) throw new Error('offer has no journey');
    return localDate(first.departureUtc, first.departureTimeZone);
  }

  function openPassenger(bookingId: string, row: SealedPassengerRow): PassengerDetailsInput {
    const sealed: SealedPassenger = {
      firstNameSealed: row.firstNameSealed,
      lastNameSealed: row.lastNameSealed,
      dateOfBirthSealed: row.dateOfBirthSealed,
    };
    const details = vault.open(bookingId, row.position, sealed);
    return { type: row.type, firstName: details.firstName, lastName: details.lastName, dateOfBirth: details.dateOfBirth };
  }

  // A booking's state for the customer. A quoted booking whose hold has passed reads as expired even before the
  // expiry worker has recorded it, so the page never shows a lapsed hold as open.
  function tripView(row: TripRow, nowIso: string, withNames: boolean): Record<string, unknown> {
    const snapshot = row.offer as OfferSnapshot;
    const offer = snapshot.offer;
    const lapsed = row.status === 'quoted' && row.holdExpiresAtUtc !== null && Date.parse(row.holdExpiresAtUtc) <= Date.parse(nowIso);
    const status = lapsed ? 'expired' : row.status;
    const base: Record<string, unknown> = {
      id: row.id,
      productType: 'flight',
      status,
      statusReason: lapsed ? 'The price hold ended before payment. Search again for current prices.' : row.statusReason,
      quotedAtUtc: row.quotedAtUtc,
      holdExpiresAtUtc: row.holdExpiresAtUtc,
      currency: row.currency,
      amountMinor: row.amountMinor,
      createdAtUtc: row.createdAtUtc,
      itinerary: journeysOf(offer),
      fare: offer.fare ?? null,
      isFixture: snapshot.source.mode === 'mock',
      passengerCount: row.passengers.length,
      // Only the facts GO holds. The airline has not confirmed the booking, no payment exists and no ticket is issued.
      airlineConfirmation: 'not_confirmed',
      payment: 'not_taken',
      tickets: 'not_issued',
      notes: [
        'This booking is not confirmed with the airline yet.',
        'No payment has been taken and no tickets have been issued.',
      ],
    };
    if (withNames) {
      base.passengers = row.passengers.map((p) => openPassenger(row.id, p));
    }
    return base;
  }

  const health = (): RouteResult => json(200, { status: 'ok' });

  const devSession = async (): Promise<RouteResult> => {
    if (!config.devJourney) return notFound();
    await ensureDevCustomer(sql);
    const nowSec = Math.floor(now().getTime() / 1000);
    const signed = signDevToken(config.jwt.hmacSecret, config.jwt.issuer, nowSec);
    return json(200, {
      accessToken: signed.token,
      tokenType: 'bearer',
      expiresAtUtc: new Date(signed.expiresAtSec * 1000).toISOString(),
      customer: { email: DEV_CUSTOMER_EMAIL, displayName: 'Development customer' },
      development: true,
      sessionSeconds: DEV_SESSION_SECONDS,
    });
  };

  const createQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const key = idempotencyKeyOf(ctx);
    if (key === null) return json(400, { status: 'bad_request', error: 'idempotency_key_required', message: 'Send an Idempotency-Key header of 8 to 128 letters, digits, dots, dashes, colons or underscores.' });

    const body = ctx.body;
    if (!isObject(body) || !isObject(body.search) || typeof body.offerId !== 'string' || body.offerId.length === 0 || body.offerId.length > 200) {
      return json(422, { status: 'invalid', errors: { offerId: 'Choose a fare to continue.' } });
    }
    if (supplier === null) {
      return json(503, { status: 'unavailable', reason: 'not_configured', message: 'Booking is not connected in this environment.' });
    }

    const parsed = parseSearchInput(body.search);
    if (!parsed.ok) return json(422, { status: 'invalid', errors: parsed.errors });

    const nowDate = now();
    const outcome = await runFlightSearch(parsed.input, todayInLagos(nowDate), supplier);
    if (outcome.status === 'invalid') return json(422, { status: 'invalid', errors: outcome.errors });
    if (outcome.status === 'unavailable') {
      return json(503, { status: 'unavailable', reason: outcome.reason, message: 'Prices are not available right now. Try again later.' });
    }
    const offer = outcome.status === 'ok' ? outcome.offers.find((candidate) => candidate.id === body.offerId) : undefined;
    if (offer === undefined) {
      return json(409, { status: 'offer_not_available', message: 'That fare is no longer available. Search again for current prices.' });
    }

    try {
      await supplier.priceOffer?.(offer, nowDate.toISOString());
    } catch (error) {
      if (error instanceof SupplierUnavailableError && error.reason === 'offer_expired') {
        return json(409, { status: 'offer_expired', message: 'That fare has expired. Search again for current prices.' });
      }
      return json(503, { status: 'unavailable', reason: 'provider_error', message: 'Prices are not available right now. Try again later.' });
    }

    const product = { offerId: offer.id, tripType: parsed.input.tripType, cabin: parsed.input.cabin, journeys: journeysOf(offer) };
    const issues = validateOfferSnapshot({
      productType: 'flight',
      currency: offer.displayPrice.currency,
      amountMinor: offer.displayPrice.amountMinor,
      validUntilUtc: offer.expiresAtUtc,
      isFixture: supplier.mode === 'mock',
      product,
    });
    if (issues.length > 0) {
      // The codes say which rule failed. The message never includes the offer or the supplier's text.
      return json(409, { status: 'offer_not_bookable', message: 'This fare cannot be booked. Search again for current prices.', codes: issues.map((i) => i.code) });
    }

    const mix = parsed.input.passengers;
    const hash = requestHash(body);
    let created;
    try {
      created = await store.createQuote({
        user: auth.userId,
        idempotencyKey: key,
        requestHash: hash,
        offerRef: offer.id,
        offerSnapshot: { source: { name: supplier.name, mode: supplier.mode }, offer },
        currency: offer.displayPrice.currency,
        amountMinor: offer.displayPrice.amountMinor,
        breakdown: quoteBreakdown(offer),
        passengerMix: { adults: mix.adults, children: mix.children, infants: mix.infants },
        cabin: parsed.input.cabin,
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.quote(auth.userId, created.quoteId);
    if (row === null) return notFound();
    return json(created.replayed ? 200 : 201, { status: created.replayed ? 'replayed' : 'held', quote: quoteView(row, now().toISOString()) });
  };

  const getQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const id = ctx.query.get('id') ?? '';
    if (!UUID.test(id)) return notFound();
    const row = await store.quote(auth.userId, id);
    if (row === null) return notFound();
    return json(200, { status: 'ok', quote: quoteView(row, now().toISOString()) });
  };

  const createBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const key = idempotencyKeyOf(ctx);
    if (key === null) return json(400, { status: 'bad_request', error: 'idempotency_key_required', message: 'Send an Idempotency-Key header of 8 to 128 letters, digits, dots, dashes, colons or underscores.' });

    const body = ctx.body;
    if (!isObject(body) || typeof body.quoteId !== 'string' || !UUID.test(body.quoteId)) {
      return json(422, { status: 'invalid', errors: { quoteId: 'Choose a fare to continue.' } });
    }
    const quote = await store.quote(auth.userId, body.quoteId);
    if (quote === null) return notFound();

    const offer = (quote.offer as unknown as OfferSnapshot).offer;
    const nowDate = now();
    const check = checkPassengers(body.passengers, quote.passengerMix, travelDateOf(offer), todayInLagos(nowDate));
    if (!check.ok) return json(422, { status: 'invalid', errors: check.errors });

    const bookingId = randomUUID();
    const sealed: SealedPassengerRow[] = check.passengers.map((p, index) => {
      const position = index + 1;
      const fields = vault.seal(bookingId, position, { firstName: p.firstName, lastName: p.lastName, dateOfBirth: p.dateOfBirth });
      return { position, type: p.type, ...fields };
    });

    let created;
    try {
      created = await store.createBooking({
        user: auth.userId,
        idempotencyKey: key,
        requestHash: requestHash(body),
        bookingId,
        quoteId: body.quoteId,
        passengers: sealed,
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const trip = await store.trip(auth.userId, created.bookingId);
    if (trip === null) return notFound();
    return json(created.replayed ? 200 : 201, {
      status: created.replayed ? 'replayed' : 'created',
      booking: tripView(trip, now().toISOString(), true),
    });
  };

  // Flight, hotel and car rental bookings together, newest first. Passenger, guest and driver names are not in the list.
  const listTrips = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const [flights, hotels, cars] = await Promise.all([store.trips(auth.userId), hotelStore.trips(auth.userId), carStore.trips(auth.userId)]);
    const nowIso = now().toISOString();
    const trips = [
      ...flights.map((row) => ({ createdAtUtc: row.createdAtUtc, view: tripView(row, nowIso, false) })),
      ...hotels.map((row) => ({ createdAtUtc: row.createdAtUtc, view: hotelTripView(row, nowIso, null) })),
      ...cars.map((row) => ({ createdAtUtc: row.createdAtUtc, view: carTripView(row, nowIso, null) })),
    ].sort((a, b) => (a.createdAtUtc < b.createdAtUtc ? 1 : a.createdAtUtc > b.createdAtUtc ? -1 : 0));
    return json(200, { status: 'ok', trips: trips.map((item) => item.view) });
  };

  // One booking with its names, whichever product it is. Another customer's booking is not found.
  const getTrip = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const id = ctx.query.get('id') ?? '';
    if (!UUID.test(id)) return notFound();
    const flight = await store.trip(auth.userId, id);
    if (flight !== null) return json(200, { status: 'ok', trip: tripView(flight, now().toISOString(), true) });
    const hotel = await hotelStore.trip(auth.userId, id);
    if (hotel !== null) return json(200, { status: 'ok', trip: hotelTripView(hotel, now().toISOString(), vault) });
    const car = await carStore.trip(auth.userId, id);
    if (car !== null) return json(200, { status: 'ok', trip: carTripView(car, now().toISOString(), vault) });
    return notFound();
  };

  // Cancels an unpaid booking that is still held. Cancelling twice is safe: the second call changes nothing.
  const cancelBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await authenticate(ctx);
    if ('status' in auth) return auth;
    const body = ctx.body;
    if (!isObject(body) || typeof body.bookingId !== 'string' || !UUID.test(body.bookingId)) {
      return json(422, { status: 'invalid', errors: { bookingId: 'Choose a booking to cancel.' } });
    }
    try {
      await store.cancel(auth.userId, body.bookingId);
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.trip(auth.userId, body.bookingId);
    if (row === null) return notFound();
    return json(200, { status: 'ok', trip: tripView(row, now().toISOString(), true) });
  };

  const hotels = hotelRoutes({
    store: hotelStore,
    vault,
    now,
    catalogueOn: config.hotelCatalogue === 'fixture',
    authenticate,
    idempotencyKeyOf,
    requestHash,
  });

  const cars = carRentalRoutes({
    store: carStore,
    vault,
    now,
    catalogueOn: config.carRentalCatalogue === 'fixture',
    authenticate,
    idempotencyKeyOf,
    requestHash,
  });

  const routes: Route[] = [
    // rateLimited: false. The platform health probe is not counted.
    { method: 'GET', path: '/health', auth: 'public', credentials: false, rateLimited: false, handler: health },
    { method: 'POST', path: SESSION_PATH, auth: 'public', crossSite: true, credentials: false, handler: devSession },
    { method: 'POST', path: QUOTES_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createQuote },
    { method: 'GET', path: QUOTE_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: getQuote },
    { method: 'POST', path: BOOKINGS_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createBooking },
    { method: 'POST', path: CANCEL_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: cancelBooking },
    { method: 'GET', path: TRIPS_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: listTrips },
    { method: 'GET', path: TRIP_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: getTrip },
    ...airportRoutes({ store: airportStore }),
    ...hotels,
    ...cars,
  ];

  const server = createServer(
    {
      allowedOrigins: config.allowedOrigins,
      https: config.https,
      maxBodyBytes: config.maxBodyBytes,
      rateLimit: config.rateLimit,
      sessionCookieName: 'go_api_session',
      onInternalError: internalErrorLogger(options.log ?? stderrSink),
    },
    routes,
  );
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  return server;
}
