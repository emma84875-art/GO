// Hotel routes for the GO API: search, property details, quotes (15-minute room holds), bookings, trips and cancellation.
// Every price is computed here from the development catalogue and the stay, never taken from the browser. Every room
// count is decided by the database. Nothing here calls a hotel or a supplier, and every hotel result says it is a
// development fixture.
//
// Routes (all bodies JSON):
//   GET  /api/hotels/destinations    public. 200 { destinations }, 503 when hotel rooms are not connected in this environment.
//   GET  /api/hotels/search?destinationId&checkIn&checkOut&rooms&adults&childAges&sort&amenity&currency&maxTotal&availableOnly
//        public. 200 { results }, 422 invalid, 503 when hotel rooms are not connected in this environment. A price limit
//        (maxTotal, whole major units) needs the currency it is in; only results in that currency are compared.
//   GET  /api/hotels/property?id&checkIn&checkOut&rooms&adults&childAges
//        public. 200 { property }, 404 unknown property, 422 when no room fits the group.
//   POST /api/hotels/quotes          bearer + Idempotency-Key. Body { propertyId, roomTypeId, checkIn, checkOut, rooms, adults, childAges }.
//   GET  /api/hotels/quote?id=       bearer. The customer's quote, or 404.
//   POST /api/hotels/bookings        bearer + Idempotency-Key. Body { quoteId, guest: { firstName, lastName } }.
//   POST /api/hotels/bookings/cancel bearer. Body { bookingId }. Cancels an unpaid, held room only.

import { randomUUID } from 'node:crypto';

import type { Route, RouteContext, RouteResult } from '../../../packages/http/src/server.ts';
import {
  FIXTURE_DESTINATIONS,
  amenitiesIn,
  isKnownDestination,
  minorPerMajor,
  buildPropertyResult,
  buildSearchResults,
  childAgesFromQuery,
  filterHotelResults,
  findProperty,
  findRoom,
  fixtureOffer,
  parseHotelSearch,
  parseStay,
  propertiesIn,
  sortHotelResults,
  HOTEL_SORTS,
  type HotelSort,
  type PropertyResult,
} from '../../../packages/hotels/src/index.ts';
import { validateOfferSnapshot } from '../../../packages/products/src/offer-snapshot.ts';
import type { PassengerVault } from '../../../packages/app/src/passenger-vault.ts';
import type { HotelQuoteRow, HotelStore, HotelTripRow } from './hotel-store.ts';
import { refusalResponse } from './http-refusals.ts';
import { todayInLagos } from './business-date.ts';

export const HOTEL_SEARCH_PATH = '/api/hotels/search';
export const HOTEL_DESTINATIONS_PATH = '/api/hotels/destinations';
export const HOTEL_PROPERTY_PATH = '/api/hotels/property';
export const HOTEL_QUOTES_PATH = '/api/hotels/quotes';
export const HOTEL_QUOTE_PATH = '/api/hotels/quote';
export const HOTEL_BOOKINGS_PATH = '/api/hotels/bookings';
export const HOTEL_CANCEL_PATH = '/api/hotels/bookings/cancel';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOLD_MINUTES = 15;

// Every hotel answer says where its rooms come from. Only the development catalogue exists in this build.
export const FIXTURE_SOURCE = { label: 'Development fixture', isFixture: true as const, mode: 'fixture' as const };
const NOT_CONNECTED = { status: 'unavailable', reason: 'not_configured', message: 'Hotel rooms are not connected in this environment. GO does not show rates it cannot book.' };

export interface HotelDeps {
  readonly store: HotelStore;
  readonly vault: PassengerVault;
  readonly now: () => Date;
  // True only in development with HOTEL_CATALOGUE=fixture. Otherwise every hotel route answers with the not-connected state.
  readonly catalogueOn: boolean;
  readonly authenticate: (ctx: RouteContext) => Promise<{ userId: string } | RouteResult>;
  readonly idempotencyKeyOf: (ctx: RouteContext) => string | null;
  readonly requestHash: (body: unknown) => string;
}

type Body = Record<string, unknown>;
const json = (status: number, body: unknown): RouteResult => ({ status, body });
const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value);
const notFound = (): RouteResult => json(404, { status: 'not_found', message: 'We could not find that.' });
const keyRequired = (): RouteResult => json(400, {
  status: 'bad_request',
  error: 'idempotency_key_required',
  message: 'Send an Idempotency-Key header of 8 to 128 letters, digits, dots, dashes, colons or underscores.',
});

// Whole numbers from the query string. Anything else becomes NaN, which validation refuses.
function intParam(value: string | null): number | undefined {
  if (value === null) return undefined;
  return /^\d{1,3}$/.test(value) ? Number(value) : Number.NaN;
}

function stayFromQuery(query: URLSearchParams): Record<string, unknown> {
  return {
    checkIn: query.get('checkIn') ?? undefined,
    checkOut: query.get('checkOut') ?? undefined,
    rooms: intParam(query.get('rooms')),
    adults: intParam(query.get('adults')),
    childAges: childAgesFromQuery(query.get('childAges')),
  };
}

export function hotelQuoteView(row: HotelQuoteRow, nowIso: string): Record<string, unknown> {
  const offer = row.offer.offer as { propertyId: string; propertyName: string; roomName: string };
  const expired = row.status === 'expired' || (row.status === 'held' && Date.parse(row.expiresAtUtc) <= Date.parse(nowIso));
  return {
    id: row.quoteId,
    productType: 'hotel',
    status: expired && row.status !== 'booked' ? 'expired' : row.status,
    expiresAtUtc: row.expiresAtUtc,
    currency: row.currency,
    amountMinor: row.amountMinor,
    breakdown: row.breakdown,
    stay: row.stay,
    property: { id: offer.propertyId, name: offer.propertyName },
    room: { id: row.stay.roomTypeId, name: offer.roomName },
    cancellation: findProperty(offer.propertyId)?.cancellation ?? null,
    source: FIXTURE_SOURCE,
    bookingId: row.bookingId,
  };
}

// A booking as the customer sees it. The lead guest's name is opened only for the owner, and only on the single-trip view.
export function hotelTripView(row: HotelTripRow, nowIso: string, vault: PassengerVault | null): Record<string, unknown> {
  const offer = row.offer.offer as { propertyId: string; propertyName: string; roomName: string };
  const lapsed = row.status === 'quoted' && row.holdExpiresAtUtc !== null && Date.parse(row.holdExpiresAtUtc) <= Date.parse(nowIso);
  const view: Record<string, unknown> = {
    id: row.id,
    productType: 'hotel',
    status: lapsed ? 'expired' : row.status,
    statusReason: lapsed ? 'The room hold ended before payment. Search again for current rooms.' : row.statusReason,
    quotedAtUtc: row.quotedAtUtc,
    holdExpiresAtUtc: row.holdExpiresAtUtc,
    currency: row.currency,
    amountMinor: row.amountMinor,
    createdAtUtc: row.createdAtUtc,
    property: { id: offer.propertyId, name: offer.propertyName, city: findProperty(offer.propertyId)?.city ?? null },
    room: { id: row.stay.roomTypeId, name: offer.roomName },
    stay: row.stay,
    guestCount: row.stay.adults + row.stay.childAges.length,
    cancellation: findProperty(offer.propertyId)?.cancellation ?? null,
    isFixture: true,
    // Only the facts GO holds. The property has not confirmed the room, no payment exists and nothing has been sent to a hotel.
    propertyConfirmation: 'not_confirmed',
    payment: 'not_taken',
    notes: ['This room is not confirmed by the property yet.', 'No payment has been taken.'],
  };
  if (vault !== null && row.guest !== null) {
    view.leadGuest = vault.openLeadGuest(row.id, row.guest);
  }
  return view;
}

export function hotelRoutes(deps: HotelDeps): Route[] {
  const { store, vault, now } = deps;
  const today = (): string => todayInLagos(now());

  // Availability for every room of every property in a destination, keyed for buildSearchResults.
  async function availabilityFor(properties: readonly { id: string; rooms: readonly { id: string }[] }[], checkIn: string, checkOut: string) {
    const map = new Map<string, number>();
    for (const property of properties) {
      for (const room of property.rooms) {
        map.set(`${property.id}|${room.id}`, await store.availability(property.id, room.id, checkIn, checkOut));
      }
    }
    return map;
  }

  const search = async (ctx: RouteContext): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    const query = ctx.query;
    const parsed = parseHotelSearch({
      destinationId: query.get('destinationId') ?? '',
      ...stayFromQuery(query),
    }, today());
    if (!parsed.ok) return json(422, { status: 'invalid', errors: parsed.errors });

    const sortRaw = query.get('sort') ?? 'price';
    if (!(HOTEL_SORTS as readonly string[]).includes(sortRaw)) return json(422, { status: 'invalid', errors: { sort: 'Choose a sort order.' } });
    const amenities = (query.get('amenity') ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    // A price limit is a whole amount in major units, up to 9 digits (a 1,000,000,000 limit is far above any fixture).
    const rawMaxTotal = query.get('maxTotal');
    const maxTotal = rawMaxTotal === null || rawMaxTotal === ''
      ? undefined
      : /^\d{1,9}$/.test(rawMaxTotal) ? Number(rawMaxTotal) : Number.NaN;
    if (maxTotal !== undefined && Number.isNaN(maxTotal)) return json(422, { status: 'invalid', errors: { maxTotal: 'Enter a whole amount.' } });
    // A price limit is compared only in the currency it is given in, using that currency's minor units.
    const currency = query.get('currency') ?? '';
    const scale = /^[A-Z]{3}$/.test(currency) ? minorPerMajor(currency) : null;
    if (maxTotal !== undefined && scale === null) {
      return json(422, { status: 'invalid', errors: { currency: 'Choose the currency the price limit is in.' } });
    }

    const input = parsed.input;
    if (!isKnownDestination(input.destinationId)) return json(422, { status: 'invalid', errors: { destinationId: 'Choose a destination.' } });
    const properties = propertiesIn(input.destinationId);
    const availability = await availabilityFor(properties, input.checkIn, input.checkOut);
    const all = buildSearchResults(input, availability);
    const results = sortHotelResults(
      filterHotelResults(all, {
        amenities,
        currency: maxTotal === undefined ? null : currency,
        maxTotalMinor: maxTotal === undefined || scale === null ? null : maxTotal * scale,
        availableOnly: query.get('availableOnly') === '1',
      }),
      sortRaw as HotelSort,
    );
    return json(200, {
      status: 'ok',
      source: FIXTURE_SOURCE,
      search: input,
      results,
      notFitting: properties.length - all.length,
      amenities: amenitiesIn(all),
      destinations: FIXTURE_DESTINATIONS,
    });
  };

  const destinations = async (): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    return json(200, { status: 'ok', source: FIXTURE_SOURCE, destinations: FIXTURE_DESTINATIONS });
  };

  const property = async (ctx: RouteContext): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    const found = findProperty(ctx.query.get('id') ?? '');
    if (!found) return notFound();
    const stay = parseStay(stayFromQuery(ctx.query), today());
    if (!stay.ok) return json(422, { status: 'invalid', errors: stay.errors });
    const availability = await availabilityFor([found], stay.stay.checkIn, stay.stay.checkOut);
    const result: PropertyResult | null = buildPropertyResult(found, stay.stay, availability);
    if (result === null) return json(422, { status: 'invalid', errors: { adults: 'No room at this property fits this group.' } });
    return json(200, { status: 'ok', source: FIXTURE_SOURCE, property: result, search: stay.stay });
  };

  const createQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const key = deps.idempotencyKeyOf(ctx);
    if (key === null || !IDEMPOTENCY_KEY.test(key)) return keyRequired();
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);

    const body = ctx.body;
    if (!isObject(body) || typeof body.propertyId !== 'string' || typeof body.roomTypeId !== 'string') {
      return json(422, { status: 'invalid', errors: { room: 'Choose a room to continue.' } });
    }
    const stay = parseStay(body, today());
    if (!stay.ok) return json(422, { status: 'invalid', errors: stay.errors });
    if (findRoom(body.propertyId, body.roomTypeId) === undefined) return notFound();

    const offer = fixtureOffer(body.propertyId, body.roomTypeId, stay.stay);
    if (offer === null) return json(422, { status: 'invalid', errors: { adults: 'This room does not fit this group.' } });

    const nowDate = now();
    const issues = validateOfferSnapshot({
      productType: 'hotel',
      currency: offer.currency,
      amountMinor: offer.totalMinor,
      validUntilUtc: new Date(nowDate.getTime() + HOLD_MINUTES * 60_000).toISOString(),
      isFixture: true,
      product: {
        offerId: offer.id,
        propertyId: offer.propertyId,
        roomTypeId: offer.roomTypeId,
        checkIn: offer.checkIn,
        checkOut: offer.checkOut,
        nights: offer.nights,
        rooms: offer.rooms,
        adults: offer.adults,
        childAges: offer.childAges,
        lines: offer.lines,
        totalMinor: offer.totalMinor,
      },
    });
    if (issues.length > 0) {
      return json(409, { status: 'offer_not_bookable', message: 'This room cannot be held. Search again for current rooms.', codes: issues.map((i) => i.code) });
    }

    let created;
    try {
      created = await store.createQuote({
        user: auth.userId,
        idempotencyKey: key,
        requestHash: deps.requestHash(body),
        offerRef: offer.id,
        offerSnapshot: { source: { name: 'GO development fixtures', mode: 'fixture' }, offer },
        propertyId: offer.propertyId,
        roomTypeId: offer.roomTypeId,
        checkIn: offer.checkIn,
        checkOut: offer.checkOut,
        rooms: offer.rooms,
        adults: offer.adults,
        childAges: offer.childAges,
        currency: offer.currency,
        amountMinor: offer.totalMinor,
        breakdown: { lines: offer.lines },
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.quote(auth.userId, created.quoteId);
    if (row === null) return notFound();
    return json(created.replayed ? 200 : 201, {
      status: created.replayed ? 'replayed' : 'held',
      quote: hotelQuoteView(row, now().toISOString()),
    });
  };

  const getQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const id = ctx.query.get('id') ?? '';
    if (!UUID.test(id)) return notFound();
    const row = await store.quote(auth.userId, id);
    if (row === null) return notFound();
    return json(200, { status: 'ok', quote: hotelQuoteView(row, now().toISOString()) });
  };

  const createBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const key = deps.idempotencyKeyOf(ctx);
    if (key === null || !IDEMPOTENCY_KEY.test(key)) return keyRequired();
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);

    const body = ctx.body;
    if (!isObject(body) || typeof body.quoteId !== 'string' || !UUID.test(body.quoteId)) {
      return json(422, { status: 'invalid', errors: { quoteId: 'Choose a room to continue.' } });
    }
    const guest = isObject(body.guest) ? body.guest : {};
    const bookingId = randomUUID();
    let sealed;
    try {
      sealed = vault.sealLeadGuest(bookingId, {
        firstName: typeof guest.firstName === 'string' ? guest.firstName : '',
        lastName: typeof guest.lastName === 'string' ? guest.lastName : '',
      });
    } catch {
      return json(422, { status: 'invalid', errors: { guest: 'Enter the lead guest name as it appears on their identity document.' } });
    }

    let created;
    try {
      created = await store.createBooking({
        user: auth.userId,
        idempotencyKey: key,
        requestHash: deps.requestHash(body),
        bookingId,
        quoteId: body.quoteId,
        firstNameSealed: sealed.firstNameSealed,
        lastNameSealed: sealed.lastNameSealed,
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.trip(auth.userId, created.bookingId);
    if (row === null) return notFound();
    return json(created.replayed ? 200 : 201, {
      status: created.replayed ? 'replayed' : 'created',
      booking: hotelTripView(row, now().toISOString(), vault),
    });
  };

  const cancelBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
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
    return json(200, { status: 'ok', booking: hotelTripView(row, now().toISOString(), vault) });
  };

  return [
    { method: 'GET', path: HOTEL_DESTINATIONS_PATH, auth: 'public', crossSite: true, credentials: false, handler: destinations },
    { method: 'GET', path: HOTEL_SEARCH_PATH, auth: 'public', crossSite: true, credentials: false, handler: search },
    { method: 'GET', path: HOTEL_PROPERTY_PATH, auth: 'public', crossSite: true, credentials: false, handler: property },
    { method: 'POST', path: HOTEL_QUOTES_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createQuote },
    { method: 'GET', path: HOTEL_QUOTE_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: getQuote },
    { method: 'POST', path: HOTEL_BOOKINGS_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createBooking },
    { method: 'POST', path: HOTEL_CANCEL_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: cancelBooking },
  ];
}
