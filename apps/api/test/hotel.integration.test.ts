// Hotel API checks against a disposable PostgreSQL database built from every migration. Runs only when API_INTEGRATION=1.
// The customers are fictional rows created in that database. Rooms are development fixtures; nothing here is a live hotel.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { loadApiConfig, ConfigError } from '../src/config.ts';
import { createApiServer, todayInLagos } from '../src/app.ts';
import { FlightStore } from '../src/flight-store.ts';
import { HotelStore } from '../src/hotel-store.ts';
import { runExpiryUntilIdle } from '../src/expire-worker.ts';
import { psqlExecutor, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { FIXTURE_PROPERTIES } from '../../../packages/hotels/src/index.ts';

const enabled = process.env.API_INTEGRATION === '1';
const SECRET = 'hotel-integration-secret-of-at-least-32-characters';
const ISSUER = 'https://test.example/auth/v1';
const ORIGIN = 'http://localhost:8080';

function sign(sub: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub, aud: 'authenticated', role: 'authenticated', iss: ISSUER, iat: nowSec, exp: nowSec + 3600, aal: 'aal1' })).toString('base64url');
  return `${header}.${payload}.${createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url')}`;
}

function daysFromToday(days: number): string {
  const d = new Date(`${todayInLagos(new Date())}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('GO hotel API against the database', { skip: !enabled && 'set API_INTEGRATION=1 with PG* variables for a disposable database' }, () => {
  let sql: SqlExecutor;
  let store: HotelStore;
  let server: Server;
  let closed: Server | null = null;
  let base: string;
  const alice = randomUUID();
  const bob = randomUUID();
  const carol = randomUUID();
  const dana = randomUUID();

  async function call(method: string, path: string, options: { token?: string; key?: string; body?: unknown; origin?: string } = {}): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = { origin: options.origin ?? ORIGIN, 'content-type': 'application/json' };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.key) headers['idempotency-key'] = options.key;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  }

  // A search or stay for the Lagos fixture property, with the query string the browser sends.
  function stayQuery(extra: Record<string, string> = {}): string {
    const params = new URLSearchParams({
      destinationId: 'lagos',
      checkIn: daysFromToday(40),
      checkOut: daysFromToday(42),
      rooms: '1',
      adults: '2',
      childAges: '',
      ...extra,
    });
    return params.toString();
  }

  before(async () => {
    sql = psqlExecutor(process.env);
    store = new HotelStore(sql);
    for (const id of [alice, bob, carol, dana]) {
      await sql(`insert into auth.users (id) values ('${id}'); insert into public.profiles (id, role) values ('${id}', 'customer') on conflict (id) do nothing;`);
    }
    const config = loadApiConfig({
      GO_ENVIRONMENT: 'development',
      API_ALLOWED_ORIGINS: ORIGIN,
      API_ALLOW_LOCAL_ORIGINS: 'true',
      API_HTTPS: 'false',
      API_JWT_SECRET: SECRET,
      API_JWT_ISSUER: ISSUER,
      GO_FIELD_KEY: randomBytes(32).toString('base64'),
      FLIGHT_SUPPLIER: 'none',
      HOTEL_CATALOGUE: 'fixture',
    });
    server = createApiServer({ config, sql });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (closed !== null) await new Promise<void>((resolve) => closed!.close(() => resolve()));
  });

  test('the database inventory matches the fixture catalogue, room for room', async () => {
    const rows = (await sql(`select property_id || ' ' || room_type_id || ' ' || capacity_rooms from public.hotel_room_inventory order by 1;`)).trim().split('\n').sort();
    const expected = FIXTURE_PROPERTIES.flatMap((p) => p.rooms.map((r) => `${p.id} ${r.id} ${r.capacityRooms}`)).sort();
    assert.deepEqual(rows, expected);
  });

  test('search lists fixture hotels with their rooms, sorted and filtered, and labels every result as a fixture', async () => {
    const search = await call('GET', `/api/hotels/search?${stayQuery()}`, { origin: ORIGIN });
    assert.equal(search.status, 200);
    assert.equal(search.body.source.isFixture, true);
    assert.equal(search.body.results.length, 1);
    const hotel = search.body.results[0];
    assert.equal(hotel.propertyId, 'fixture_lagos_marina');
    assert.equal(hotel.isFixture, true);
    assert.equal(hotel.fromTotalMinor, 8_500_000 * 2, 'two nights in the cheapest room');
    assert.ok(hotel.rooms.every((room: any) => room.available === true));

    const pool = await call('GET', `/api/hotels/search?${stayQuery({ amenity: 'Pool' })}`);
    assert.equal(pool.body.results.length, 1);
    const noBreakfast = await call('GET', `/api/hotels/search?${stayQuery({ amenity: 'Pool,Breakfast room' })}`);
    assert.equal(noBreakfast.body.results.length, 0, 'every amenity must be offered');
    const london = await call('GET', `/api/hotels/search?${stayQuery({ destinationId: 'london', adults: '1' })}`);
    assert.equal(london.body.results[0].propertyId, 'fixture_london_river');
  });

  test('search refuses a bad destination, dates, room count and sort order with the fields named', async () => {
    const bad = await call('GET', `/api/hotels/search?${stayQuery({ destinationId: 'atlantis' })}`);
    assert.equal(bad.status, 422);
    assert.ok(bad.body.errors.destinationId);
    const stay = await call('GET', `/api/hotels/search?${stayQuery({ checkOut: daysFromToday(39) })}`);
    assert.ok(stay.body.errors.checkOut);
    const rooms = await call('GET', `/api/hotels/search?${stayQuery({ rooms: '9' })}`);
    assert.ok(rooms.body.errors.rooms);
    const sort = await call('GET', `/api/hotels/search?${stayQuery({ sort: 'weird' })}`);
    assert.ok(sort.body.errors.sort);
    const past = await call('GET', `/api/hotels/search?${stayQuery({ checkIn: '2020-01-01', checkOut: '2020-01-02' })}`);
    assert.ok(past.body.errors.checkIn);
  });

  test('a property page shows its amenities, policy and the rooms that fit the group', async () => {
    const property = await call('GET', `/api/hotels/property?id=fixture_lagos_marina&${stayQuery({ adults: '2', childAges: '5' })}`);
    assert.equal(property.status, 200);
    assert.ok(property.body.property.amenities.includes('Pool'));
    assert.match(property.body.property.cancellation, /before payment/);
    assert.ok(property.body.property.rooms.some((room: any) => room.roomTypeId === 'family_room'));
    assert.equal((await call('GET', `/api/hotels/property?id=fixture_nope&${stayQuery()}`)).status, 404);
    const noFit = await call('GET', `/api/hotels/property?id=fixture_london_river&${stayQuery({ destinationId: 'london', adults: '8' })}`);
    assert.equal(noFit.status, 422);
  });

  test('a hotel quote needs a key, refuses a room that does not fit, and prices on the server', async () => {
    const quoteBody = {
      propertyId: 'fixture_lagos_marina',
      roomTypeId: 'standard_double',
      checkIn: daysFromToday(40),
      checkOut: daysFromToday(42),
      rooms: 1,
      adults: 2,
      childAges: [],
    };
    assert.equal((await call('POST', '/api/hotels/quotes', { token: sign(alice), body: quoteBody })).status, 400);
    assert.equal((await call('POST', '/api/hotels/quotes', { body: quoteBody, key: 'hotel-q-anon-01' })).status, 401);
    const family = await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-q-fit-0001', body: { ...quoteBody, roomTypeId: 'family_room', adults: 1 } });
    assert.equal(family.status, 422);
    assert.equal((await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-q-room-01', body: { ...quoteBody, roomTypeId: 'penthouse' } })).status, 404);

    // A client-supplied price is ignored. The server prices two nights of one standard double.
    const created = await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-q-price-01', body: { ...quoteBody, amountMinor: 1 } });
    assert.equal(created.status, 201);
    assert.equal(created.body.quote.amountMinor, 17_000_000);
    assert.equal(created.body.quote.source.isFixture, true);
    assert.equal(created.body.quote.status, 'held');
    assert.match(created.body.quote.cancellation, /before payment/);

    const replay = await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-q-price-01', body: { ...quoteBody, amountMinor: 1 } });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.quote.id, created.body.quote.id);
    const conflict = await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-q-price-01', body: { ...quoteBody, rooms: 2 } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.status, 'idempotency_conflict');

    const quote = await call('GET', `/api/hotels/quote?id=${created.body.quote.id}`, { token: sign(alice) });
    assert.equal(quote.status, 200);
    assert.equal((await call('GET', `/api/hotels/quote?id=${created.body.quote.id}`, { token: sign(bob) })).status, 404, 'another customer cannot read the quote');
  });

  test('rooms are sold out when the whole stay is taken, and free again once released', async () => {
    const stay = { propertyId: 'fixture_lagos_marina', roomTypeId: 'standard_double', checkIn: daysFromToday(60), checkOut: daysFromToday(61), adults: 1, childAges: [] };
    const bulk = await call('POST', '/api/hotels/quotes', { token: sign(bob), key: 'hotel-sold-bulk-01', body: { ...stay, rooms: 3, adults: 3 } });
    assert.equal(bulk.status, 201, 'three rooms are free before anyone else books');
    const soldOut = await call('POST', '/api/hotels/quotes', { token: sign(carol), key: 'hotel-sold-out-01', body: { ...stay, rooms: 1 } });
    assert.equal(soldOut.status, 409);
    assert.equal(soldOut.body.status, 'sold_out');

    const search = await call('GET', `/api/hotels/search?${stayQuery({ checkIn: stay.checkIn, checkOut: stay.checkOut, adults: '1' })}`);
    const standard = search.body.results[0].rooms.find((room: any) => room.roomTypeId === 'standard_double');
    assert.equal(standard.available, false, 'the room is shown as sold out, not bookable');
    assert.equal(search.body.results[0].fromTotalMinor, null, 'no room is bookable for this night, so the property has no price');
    const freeWeek = await call('POST', '/api/hotels/quotes', { token: sign(carol), key: 'hotel-sold-other-01', body: { ...stay, checkIn: daysFromToday(62), checkOut: daysFromToday(63), rooms: 1 } });
    assert.equal(freeWeek.status, 201, 'a different night is still free');
  });

  test('a booking keeps the customer name sealed at rest, shows it to the owner only, and appears in trips', async () => {
    const quoteBody = { propertyId: 'fixture_lagos_marina', roomTypeId: 'standard_double', checkIn: daysFromToday(70), checkOut: daysFromToday(72), rooms: 1, adults: 2, childAges: [] };
    const quote = await call('POST', '/api/hotels/quotes', { token: sign(dana), key: 'hotel-book-quote-1', body: quoteBody });
    assert.equal(quote.status, 201);

    assert.equal((await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-book-bad-01', body: { quoteId: quote.body.quote.id, guest: { firstName: 'Dana', lastName: '' } } })).status, 422);
    const created = await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-book-good-01', body: { quoteId: quote.body.quote.id, guest: { firstName: 'Dana', lastName: 'Eze' } } });
    assert.equal(created.status, 201);
    const booking = created.body.booking;
    assert.equal(booking.productType, 'hotel');
    assert.equal(booking.status, 'quoted');
    assert.equal(booking.propertyConfirmation, 'not_confirmed');
    assert.equal(booking.payment, 'not_taken');
    assert.deepEqual(booking.leadGuest, { firstName: 'Dana', lastName: 'Eze' });

    const sealed = (await sql(`select first_name_sealed || ' ' || last_name_sealed from public.hotel_booking_guests where booking_id = '${booking.id}';`)).trim();
    assert.equal(sealed.includes('Dana'), false, 'the name is not stored in plain text');
    assert.equal(sealed.includes('Eze'), false);

    const replay = await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-book-good-01', body: { quoteId: quote.body.quote.id, guest: { firstName: 'Dana', lastName: 'Eze' } } });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.booking.id, booking.id);
    const reuse = await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-book-good-02', body: { quoteId: quote.body.quote.id, guest: { firstName: 'Dana', lastName: 'Eze' } } });
    assert.equal(reuse.status, 409);
    assert.equal(reuse.body.status, 'quote_used');

    const trips = await call('GET', '/api/trips', { token: sign(dana) });
    const hotelTrip = trips.body.trips.find((trip: any) => trip.id === booking.id);
    assert.equal(hotelTrip.productType, 'hotel');
    assert.equal(hotelTrip.leadGuest, undefined, 'the trip list has no names');
    const single = await call('GET', `/api/trip?id=${booking.id}`, { token: sign(dana) });
    assert.equal(single.body.trip.leadGuest.firstName, 'Dana');
    assert.equal((await call('GET', `/api/trip?id=${booking.id}`, { token: sign(alice) })).status, 404, 'another customer cannot see the booking');
  });

  test('cancelling releases the room, cancelling twice is safe, and the cancelled booking shows as cancelled', async () => {
    const stay = { propertyId: 'fixture_london_river', roomTypeId: 'classic_double', checkIn: daysFromToday(80), checkOut: daysFromToday(81), rooms: 2, adults: 2, childAges: [] };
    const first = await call('POST', '/api/hotels/quotes', { token: sign(alice), key: 'hotel-cancel-q-01', body: stay });
    assert.equal(first.status, 201);
    const booked = await call('POST', '/api/hotels/bookings', { token: sign(alice), key: 'hotel-cancel-b-01', body: { quoteId: first.body.quote.id, guest: { firstName: 'Alice', lastName: 'Bell' } } });
    assert.equal(booked.status, 201);
    assert.equal((await call('POST', '/api/hotels/quotes', { token: sign(bob), key: 'hotel-cancel-q-02', body: { ...stay, rooms: 1, adults: 1 } })).status, 409, 'both London rooms are held by the booking');

    const cancelled = await call('POST', '/api/hotels/bookings/cancel', { token: sign(alice), body: { bookingId: booked.body.booking.id } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.booking.status, 'cancelled');
    const again = await call('POST', '/api/hotels/bookings/cancel', { token: sign(alice), body: { bookingId: booked.body.booking.id } });
    assert.equal(again.status, 200);
    assert.equal(again.body.booking.status, 'cancelled');
    assert.equal((await call('POST', '/api/hotels/bookings/cancel', { token: sign(bob), body: { bookingId: booked.body.booking.id } })).status, 404);

    const released = await call('POST', '/api/hotels/quotes', { token: sign(carol), key: 'hotel-cancel-q-03', body: stay });
    assert.equal(released.status, 201, 'the released rooms can be booked again');
  });

  test('a hold that ended before booking refuses the booking, and a lapsed booking expires once', async () => {
    const stay = { propertyId: 'fixture_london_river', roomTypeId: 'classic_double', checkIn: daysFromToday(90), checkOut: daysFromToday(91), rooms: 1, adults: 1, childAges: [] };
    const held = await call('POST', '/api/hotels/quotes', { token: sign(dana), key: 'hotel-lapse-q-01', body: stay });
    await sql(`set session_replication_role = replica; update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute' where id = '${held.body.quote.id}';`);
    const refused = await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-lapse-b-01', body: { quoteId: held.body.quote.id, guest: { firstName: 'Dana', lastName: 'Eze' } } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.status, 'hold_expired');

    const lapsed = await call('POST', '/api/hotels/quotes', { token: sign(dana), key: 'hotel-lapse-q-02', body: stay });
    const booked = await call('POST', '/api/hotels/bookings', { token: sign(dana), key: 'hotel-lapse-b-02', body: { quoteId: lapsed.body.quote.id, guest: { firstName: 'Dana', lastName: 'Eze' } } });
    assert.equal(booked.status, 201);
    await sql(`set session_replication_role = replica; update public.bookings set hold_expires_at = now() - interval '1 minute' where id = '${booked.body.booking.id}';`);
    const shown = await call('GET', `/api/trip?id=${booked.body.booking.id}`, { token: sign(dana) });
    assert.equal(shown.body.trip.status, 'expired', 'a lapsed hold never reads as open');

    const expiry = await runExpiryUntilIdle(new FlightStore(sql), 100, 1000, store);
    assert.ok(expiry.bookingsExpired >= 1);
    const after = await runExpiryUntilIdle(new FlightStore(sql), 100, 1000, store);
    assert.equal(after.bookingsExpired, 0, 'a second pass expires nothing new');
    const expired = await call('GET', `/api/trip?id=${booked.body.booking.id}`, { token: sign(dana) });
    assert.equal(expired.body.trip.status, 'expired');
    const cancel = await call('POST', '/api/hotels/bookings/cancel', { token: sign(dana), body: { bookingId: booked.body.booking.id } });
    assert.equal(cancel.status, 409);
    assert.equal(cancel.body.status, 'not_cancellable');
  });

  test('destinations come from the catalogue, and a price limit is refused unless it names its currency', async () => {
    const destinations = await call('GET', '/api/hotels/destinations', { origin: ORIGIN });
    assert.equal(destinations.status, 200);
    assert.deepEqual(destinations.body.destinations.map((item: { id: string }) => item.id).sort(), ['lagos', 'london']);
    const noCurrency = await call('GET', `/api/hotels/search?${stayQuery({ maxTotal: '200000' })}`);
    assert.equal(noCurrency.status, 422);
    assert.ok(noCurrency.body.errors.currency);
    const lowerCase = await call('GET', `/api/hotels/search?${stayQuery({ maxTotal: '200000', currency: 'ngn' })}`);
    assert.equal(lowerCase.status, 422);
    const unknownDestination = await call('GET', `/api/hotels/search?${stayQuery({ destinationId: 'atlantis' })}`);
    assert.ok(unknownDestination.body.errors.destinationId);
    const ngn = await call('GET', `/api/hotels/search?${stayQuery({ maxTotal: '200000', currency: 'NGN' })}`);
    assert.equal(ngn.status, 200);
    assert.ok(ngn.body.results.length >= 1);
    assert.ok(ngn.body.results.every((item: { currency: string }) => item.currency === 'NGN'));
  });

  test('with the catalogue switched off, every hotel route says it is not connected', async () => {
    const offConfig = loadApiConfig({
      GO_ENVIRONMENT: 'development',
      API_ALLOWED_ORIGINS: ORIGIN,
      API_ALLOW_LOCAL_ORIGINS: 'true',
      API_HTTPS: 'false',
      API_JWT_SECRET: SECRET,
      API_JWT_ISSUER: ISSUER,
      GO_FIELD_KEY: randomBytes(32).toString('base64'),
    });
    closed = createApiServer({ config: offConfig, sql });
    await new Promise<void>((resolve) => closed!.listen(0, '127.0.0.1', () => resolve()));
    const address = closed.address();
    const offBase = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
    const response = await fetch(`${offBase}/api/hotels/search?${stayQuery()}`, { headers: { origin: ORIGIN } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).reason, 'not_configured');
    const destinations = await fetch(`${offBase}/api/hotels/destinations`, { headers: { origin: ORIGIN } });
    assert.equal(destinations.status, 503);
  });

  test('production refuses the hotel fixture catalogue', () => {
    assert.throws(() => loadApiConfig({
      GO_ENVIRONMENT: 'production',
      API_ALLOWED_ORIGINS: 'https://go.example',
      API_JWT_SECRET: SECRET,
      API_JWT_ISSUER: ISSUER,
      GO_FIELD_KEY: randomBytes(32).toString('base64'),
      HOTEL_CATALOGUE: 'fixture',
    }), ConfigError);
  });
});
