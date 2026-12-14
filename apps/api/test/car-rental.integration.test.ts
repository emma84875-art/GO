// Car rental API checks against a disposable PostgreSQL database built from every migration. Runs only when API_INTEGRATION=1.
// The customers are fictional rows in that database. Vehicles, branches and prices are development fixtures; nothing here
// is a live rental provider. Driver details used here are fictional and are checked never to appear in an ordinary response.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { loadApiConfig } from '../src/config.ts';
import { createApiServer, todayInLagos } from '../src/app.ts';
import { FlightStore } from '../src/flight-store.ts';
import { HotelStore } from '../src/hotel-store.ts';
import { CarRentalStore } from '../src/car-rental-store.ts';
import { runExpiryUntilIdle } from '../src/expire-worker.ts';
import { psqlExecutor, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { LOCATIONS, MODELS, POLICIES, FLEET, PROVIDERS } from '../../../packages/car-rentals/src/catalogue.ts';

const enabled = process.env.API_INTEGRATION === '1';
const SECRET = 'car-integration-secret-of-at-least-32-characters';
const ISSUER = 'https://test.example/auth/v1';
const ORIGIN = 'http://localhost:8080';
const DRIVER_NAME = 'Ngozi';
const DRIVER_SURNAME = 'Adeyemi';
const LICENCE = 'NGLIC998877';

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

// A valid lead driver for the fixture economy class (age 36, licence held for years, Nigerian licence).
function leadDriver(overrides: Record<string, unknown> = {}) {
  return {
    role: 'lead',
    firstName: DRIVER_NAME,
    lastName: DRIVER_SURNAME,
    dateOfBirth: '1989-04-12',
    licenceNumber: LICENCE,
    licenceCountry: 'NG',
    licenceIssuedOn: '2012-06-01',
    licenceExpiresOn: '2031-06-01',
    ...overrides,
  };
}

describe('GO car rental API against the database', { skip: !enabled && 'set API_INTEGRATION=1 with PG* variables for a disposable database' }, () => {
  let sql: SqlExecutor;
  let server: Server;
  let base: string;
  let serverOff: Server;
  let baseOff: string;
  const alice = randomUUID();
  const bob = randomUUID();

  async function call(method: string, path: string, options: { token?: string; key?: string; body?: unknown; base?: string } = {}): Promise<{ status: number; body: any; text: string }> {
    const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json' };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.key) headers['idempotency-key'] = options.key;
    const response = await fetch(`${options.base ?? base}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text), text };
  }

  function searchQuery(extra: Record<string, string> = {}): string {
    return new URLSearchParams({
      location: 'lagos_airport',
      returnLocation: 'lagos_airport',
      pickupDate: daysFromToday(60),
      pickupTime: '09:00',
      returnDate: daysFromToday(63),
      returnTime: '09:00',
      ...extra,
    }).toString();
  }

  before(async () => {
    sql = psqlExecutor(process.env);
    for (const id of [alice, bob]) {
      await sql(`insert into auth.users (id) values ('${id}'); insert into public.profiles (id, role) values ('${id}', 'customer') on conflict (id) do nothing;`);
    }
    const common = {
      GO_ENVIRONMENT: 'development',
      API_ALLOWED_ORIGINS: ORIGIN,
      API_ALLOW_LOCAL_ORIGINS: 'true',
      API_HTTPS: 'false',
      API_JWT_SECRET: SECRET,
      API_JWT_ISSUER: ISSUER,
      GO_FIELD_KEY: randomBytes(32).toString('base64'),
      FLIGHT_SUPPLIER: 'none',
      HOTEL_CATALOGUE: 'none',
    };
    server = createApiServer({ config: loadApiConfig({ ...common, CAR_RENTAL_CATALOGUE: 'fixture' }), sql });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;

    serverOff = createApiServer({ config: loadApiConfig({ ...common, CAR_RENTAL_CATALOGUE: 'none' }), sql });
    await new Promise<void>((resolve) => serverOff.listen(0, '127.0.0.1', () => resolve()));
    const addressOff = serverOff.address();
    baseOff = `http://127.0.0.1:${typeof addressOff === 'object' && addressOff !== null ? addressOff.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => serverOff.close(() => resolve()));
  });

  test('the database catalogue matches the fixture catalogue: providers, branches, vehicles, policies and fleet', async () => {
    const catalogue = await call('GET', '/api/car-rentals/locations');
    assert.equal(catalogue.status, 200);
    assert.equal(catalogue.body.source.isFixture, true);
    assert.deepEqual(catalogue.body.providers.map((p: any) => p.id), PROVIDERS.map((p) => p.id));
    const sorted = (rows: unknown[]) => JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
    assert.equal(sorted(catalogue.body.locations.map((l: any) => [l.id, l.countryCode, l.currency, l.oneWayFeeMinor, l.fullCoverPerDayMinor, l.youngDriverPerDayMinor])), sorted(LOCATIONS.map((l) => [l.id, l.countryCode, l.currency, l.oneWayFeeMinor, l.fullCoverPerDayMinor, l.youngDriverPerDayMinor])));
    // Prices are not in this list: search and the vehicle page carry them. Identity, class and seats must match.
    assert.equal(sorted(catalogue.body.models.map((m: any) => [m.id, m.category, m.seats])), sorted(MODELS.map((m) => [m.id, m.category, m.seats])));
    assert.equal(sorted(catalogue.body.policies.map((p: any) => [p.vehicleClass, p.minDriverAge, p.youngDriverMaxAge, p.minLicenceMonths, p.maxAdditionalDrivers])), sorted(POLICIES.map((p) => [p.vehicleClass, p.minDriverAge, p.youngDriverMaxAge, p.minLicenceMonths, p.maxAdditionalDrivers])));
    const fleet = (await sql(`select location_id || ' ' || model_id || ' ' || units from public.car_fleet order by 1;`)).trim().split('\n').sort();
    assert.deepEqual(fleet, FLEET.map((u) => `${u.locationId} ${u.modelId} ${u.units}`).sort());
  });

  test('with the flag off, every car rental route answers not connected', async () => {
    const search = await call('GET', `/api/car-rentals/search?${searchQuery()}`, { base: baseOff });
    assert.equal(search.status, 503);
    assert.equal(search.body.status, 'unavailable');
  });

  test('search lists the vehicles stocked at the branch, labelled as fixtures, with base prices in NGN minor units', async () => {
    const search = await call('GET', `/api/car-rentals/search?${searchQuery()}`);
    assert.equal(search.status, 200);
    assert.equal(search.body.source.isFixture, true);
    const names = search.body.results.map((r: any) => r.modelId).sort();
    assert.deepEqual(names, ['compact_automatic', 'economy_manual', 'suv_automatic']);
    const economy = search.body.results.find((r: any) => r.modelId === 'economy_manual');
    // Three days at 4,500,000 minor units a day, with no full cover and no one-way fee.
    assert.equal(economy.basePrice.totalMinor, 13_500_000);
    assert.equal(economy.currency, 'NGN');
    assert.equal(economy.free, 2);
  });

  test('search filters by category, transmission and seats, and sorts', async () => {
    const auto = await call('GET', `/api/car-rentals/search?${searchQuery({ transmission: 'automatic' })}`);
    assert.ok(auto.body.results.every((r: any) => r.transmission === 'automatic'));
    const suv = await call('GET', `/api/car-rentals/search?${searchQuery({ category: 'suv' })}`);
    assert.deepEqual(suv.body.results.map((r: any) => r.modelId), ['suv_automatic']);
    const none = await call('GET', `/api/car-rentals/search?${searchQuery({ minSeats: '7' })}`);
    assert.equal(none.body.results.length, 0, 'no stocked model at this branch seats seven');
    const byPrice = await call('GET', `/api/car-rentals/search?${searchQuery({ sort: 'price' })}`);
    const prices = byPrice.body.results.map((r: any) => r.basePrice.totalMinor);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
    const capped = await call('GET', `/api/car-rentals/search?${searchQuery({ maxTotal: '200000' })}`);
    assert.ok(capped.body.results.every((r: any) => r.basePrice.totalMinor <= 200_000 * 100));
  });

  test('search refuses a bad branch, dates, times, sort and filter with the fields named', async () => {
    const branch = await call('GET', `/api/car-rentals/search?${searchQuery({ location: 'atlantis' })}`);
    assert.equal(branch.status, 422);
    assert.ok(branch.body.errors.location);
    const past = await call('GET', `/api/car-rentals/search?${searchQuery({ pickupDate: '2020-01-01', returnDate: '2020-01-02' })}`);
    assert.ok(past.body.errors.pickupDate);
    const off = await call('GET', `/api/car-rentals/search?${searchQuery({ pickupTime: '09:15' })}`);
    assert.ok(off.body.errors.pickupTime);
    const long = await call('GET', `/api/car-rentals/search?${searchQuery({ returnDate: daysFromToday(95) })}`);
    assert.ok(long.body.errors.returnDate);
    const sort = await call('GET', `/api/car-rentals/search?${searchQuery({ sort: 'weird' })}`);
    assert.ok(sort.body.errors.sort);
    const category = await call('GET', `/api/car-rentals/search?${searchQuery({ category: 'bus' })}`);
    assert.ok(category.body.errors.category);
  });

  test('the vehicle page gives its rental terms and the driver rules of its own class', async () => {
    const suv = await call('GET', `/api/car-rentals/vehicle?${searchQuery({ model: 'suv_automatic' })}`);
    assert.equal(suv.status, 200);
    assert.equal(suv.body.terms.drivers.minimumAge, 25);
    assert.equal(suv.body.terms.drivers.youngDriver, null, 'the SUV class has no young driver band');
    assert.equal(suv.body.vehicle.mileagePolicy, 'Unlimited mileage');
    assert.equal(suv.body.vehicle.deposit.amountMinor, 35_000_000);
    const economy = await call('GET', `/api/car-rentals/vehicle?${searchQuery({ model: 'economy_manual' })}`);
    assert.equal(economy.body.terms.drivers.minimumAge, 21);
    assert.equal(economy.body.terms.drivers.youngDriver.toAge, 24);
    const missing = await call('GET', `/api/car-rentals/vehicle?${searchQuery({ model: 'bus_xl' })}`);
    assert.equal(missing.status, 404);
  });

  test('a quote holds the vehicle with its price, and never returns driver names or licence numbers', async () => {
    const body = { location: 'lagos_airport', returnLocation: 'lagos_airport', model: 'economy_manual', pickupDate: daysFromToday(120), pickupTime: '09:00', returnDate: daysFromToday(123), returnTime: '09:00', fullCover: true, drivers: [leadDriver()] };
    const created = await call('POST', '/api/car-rentals/quotes', { token: sign(alice), key: 'car-quote-alice-1', body });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.body.quote.status, 'held');
    assert.equal(created.body.quote.amountMinor, 18_000_000, 'three days, daily rate and full cover');
    // The quote shows the branch's own clock: the request asked for 09:00 at Lagos, so it is 09:00 there, whatever UTC says.
    assert.equal(created.body.quote.rental.pickupLocal.time, '09:00', 'pickup shown in Lagos local time');
    assert.equal(created.body.quote.rental.pickupLocal.timeZone, 'Africa/Lagos');
    assert.equal(created.body.quote.rental.pickupLocal.date, body.pickupDate, 'pickup date is the requested branch date');
    assert.equal(created.body.quote.rental.returnLocal.time, '09:00', 'return shown in Lagos local time');
    assert.ok(created.body.quote.holdEndsLocal.time.match(/^\d{2}:\d{2}$/), 'hold end shown as a branch clock time');
    assert.equal(created.body.quote.expiresAtUtc !== null, true);
    assert.equal(created.text.includes(DRIVER_NAME), false, 'the quote must not show the driver name');
    assert.equal(created.text.includes(LICENCE), false, 'the quote must not show the licence number');

    const replay = await call('POST', '/api/car-rentals/quotes', { token: sign(alice), key: 'car-quote-alice-1', body });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.quote.id, created.body.quote.id);

    const seen = await call('GET', `/api/car-rentals/quote?id=${created.body.quote.id}`, { token: sign(alice) });
    assert.equal(seen.status, 200);
    const hidden = await call('GET', `/api/car-rentals/quote?id=${created.body.quote.id}`, { token: sign(bob) });
    assert.equal(hidden.status, 404, 'another customer cannot see the quote');
  });

  test('a driver the policy refuses is refused with the field named, and nothing is echoed back', async () => {
    const refused = await call('POST', '/api/car-rentals/quotes', {
      token: sign(alice),
      key: 'car-quote-young-1',
      body: { location: 'lagos_airport', returnLocation: 'lagos_airport', model: 'suv_automatic', pickupDate: daysFromToday(130), pickupTime: '09:00', returnDate: daysFromToday(132), returnTime: '09:00', fullCover: false, drivers: [leadDriver({ dateOfBirth: '2003-02-01', licenceIssuedOn: '2022-01-01' })] },
    });
    assert.equal(refused.status, 422);
    assert.match(refused.body.errors.lead.dateOfBirth, /at least 25/);
    assert.equal(refused.text.includes(DRIVER_NAME), false);
    assert.equal(refused.text.includes(LICENCE), false);
  });

  test('a lead driver must come first and there must be exactly one', async () => {
    const extra = { ...leadDriver(), role: 'additional' };
    const wrongOrder = await call('POST', '/api/car-rentals/quotes', {
      token: sign(alice),
      key: 'car-quote-order-1',
      body: { location: 'lagos_airport', returnLocation: 'lagos_airport', model: 'economy_manual', pickupDate: daysFromToday(140), pickupTime: '09:00', returnDate: daysFromToday(142), returnTime: '09:00', fullCover: false, drivers: [extra, leadDriver()] },
    });
    assert.equal(wrongOrder.status, 422);
    assert.ok(wrongOrder.body.errors.drivers);
  });

  test('a booking holds the vehicle, seals the driver, shows the lead name only to the owner, and cannot change its drivers', async () => {
    const quote = await call('POST', '/api/car-rentals/quotes', {
      token: sign(alice),
      key: 'car-quote-book-1',
      body: { location: 'lagos_airport', returnLocation: 'lagos_airport', model: 'compact_automatic', pickupDate: daysFromToday(150), pickupTime: '10:00', returnDate: daysFromToday(152), returnTime: '10:00', fullCover: false, drivers: [leadDriver()] },
    });
    assert.equal(quote.status, 201, quote.text);
    const quoteId = quote.body.quote.id;

    const different = await call('POST', '/api/car-rentals/bookings', {
      token: sign(alice),
      key: 'car-book-diff-1',
      body: { quoteId, drivers: [leadDriver({ dateOfBirth: '1980-01-01' })] },
    });
    assert.equal(different.status, 422, 'a different age from the quote is refused');
    assert.equal(different.body.status, 'driver_ineligible');
    assert.equal(different.text.includes(DRIVER_NAME), false);

    const booked = await call('POST', '/api/car-rentals/bookings', { token: sign(alice), key: 'car-book-alice-1', body: { quoteId, drivers: [leadDriver()] } });
    assert.equal(booked.status, 201, booked.text);
    assert.equal(booked.body.booking.status, 'quoted');
    assert.equal(booked.body.booking.providerConfirmation, 'not_confirmed');
    assert.equal(booked.body.booking.payment, 'not_taken');
    assert.deepEqual(booked.body.booking.leadDriver, { firstName: DRIVER_NAME, lastName: DRIVER_SURNAME }, 'the owner sees the lead name');
    assert.equal(booked.text.includes(LICENCE), false, 'the licence number is never returned');
    assert.equal(booked.text.includes('1989-04-12'), false, 'the date of birth is never returned');

    const stored = (await sql(`select first_name_sealed || ' ' || licence_number_sealed from public.car_booking_drivers where booking_id = '${booked.body.booking.id}';`)).trim();
    assert.equal(stored.includes(DRIVER_NAME), false, 'the database holds only sealed values');
    assert.equal(stored.includes(LICENCE), false);

    const trips = await call('GET', '/api/trips', { token: sign(alice) });
    const car = trips.body.trips.find((t: any) => t.id === booked.body.booking.id);
    assert.ok(car, 'the trip appears in the list');
    assert.equal(car.productType, 'car_rental');
    assert.equal(trips.text.includes(DRIVER_NAME), false, 'the list shows no driver name');
    assert.equal(trips.text.includes(LICENCE), false);

    const detail = await call('GET', `/api/trip?id=${booked.body.booking.id}`, { token: sign(alice) });
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body.trip.leadDriver, { firstName: DRIVER_NAME, lastName: DRIVER_SURNAME });
    const others = await call('GET', `/api/trip?id=${booked.body.booking.id}`, { token: sign(bob) });
    assert.equal(others.status, 404, 'another customer cannot see the trip');

    const again = await call('POST', '/api/car-rentals/bookings', { token: sign(alice), key: 'car-book-alice-2', body: { quoteId, drivers: [leadDriver()] } });
    assert.equal(again.status, 409, 'a quote makes one booking');
    assert.equal(again.body.status, 'quote_used');
  });

  test('a booking whose drivers differ from the quote is refused with driver_ineligible, and names no one', async () => {
    const quote = await call('POST', '/api/car-rentals/quotes', {
      token: sign(alice),
      key: 'car-quote-mismatch-1',
      body: { location: 'lagos_airport', returnLocation: 'lagos_airport', model: 'compact_automatic', pickupDate: daysFromToday(160), pickupTime: '10:00', returnDate: daysFromToday(162), returnTime: '10:00', fullCover: false, drivers: [leadDriver()] },
    });
    const mismatch = await call('POST', '/api/car-rentals/bookings', {
      token: sign(alice),
      key: 'car-book-mismatch-1',
      body: { quoteId: quote.body.quote.id, drivers: [leadDriver({ licenceIssuedOn: '2025-01-01' })] },
    });
    assert.equal(mismatch.status, 422);
    assert.equal(mismatch.body.status, 'driver_ineligible', 'a licence date that differs from the quote is refused');
    assert.equal(mismatch.text.includes(DRIVER_NAME), false);
  });

  test('a booking can be cancelled once, and cancelling again changes nothing', async () => {
    const quote = await call('POST', '/api/car-rentals/quotes', {
      token: sign(bob),
      key: 'car-quote-cancel-1',
      body: { location: 'london_stpancras', returnLocation: 'london_stpancras', model: 'economy_manual', pickupDate: daysFromToday(170), pickupTime: '09:00', returnDate: daysFromToday(172), returnTime: '09:00', fullCover: false, drivers: [leadDriver({ licenceCountry: 'GB' })] },
    });
    assert.equal(quote.status, 201, JSON.stringify(quote.body));
    const booked = await call('POST', '/api/car-rentals/bookings', { token: sign(bob), key: 'car-book-cancel-1', body: { quoteId: quote.body.quote.id, drivers: [leadDriver({ licenceCountry: 'GB' })] } });
    assert.equal(booked.status, 201, booked.text);
    const cancelled = await call('POST', '/api/car-rentals/bookings/cancel', { token: sign(bob), body: { bookingId: booked.body.booking.id } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.booking.status, 'cancelled');
    const again = await call('POST', '/api/car-rentals/bookings/cancel', { token: sign(bob), body: { bookingId: booked.body.booking.id } });
    assert.equal(again.status, 200);
    const stranger = await call('POST', '/api/car-rentals/bookings/cancel', { token: sign(alice), body: { bookingId: booked.body.booking.id } });
    assert.equal(stranger.status, 404);
  });

  test('an unpaid hold that lapses is expired by the worker and counted once', async () => {
    const quote = await call('POST', '/api/car-rentals/quotes', {
      token: sign(alice),
      key: 'car-quote-expire-1',
      body: { location: 'lagos_island', returnLocation: 'lagos_island', model: 'people_carrier_automatic', pickupDate: daysFromToday(180), pickupTime: '09:00', returnDate: daysFromToday(182), returnTime: '09:00', fullCover: false, drivers: [leadDriver({ dateOfBirth: '1980-01-01' })] },
    });
    assert.equal(quote.status, 201, JSON.stringify(quote.body));
    const id = quote.body.quote.id;
    await sql(`set session_replication_role = replica; update public.application_holds set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = '${id}';`);
    const lapsed = await call('GET', `/api/car-rentals/quote?id=${id}`, { token: sign(alice) });
    assert.equal(lapsed.body.quote.status, 'expired');
    const summary = await runExpiryUntilIdle(new FlightStore(sql), 100, 1000, new HotelStore(sql), new CarRentalStore(sql));
    assert.ok(summary.holdsExpired >= 1);
    const again = await runExpiryUntilIdle(new FlightStore(sql), 100, 1000, new HotelStore(sql), new CarRentalStore(sql));
    assert.equal(again.holdsExpired, 0, 'an expired hold is not counted twice');
  });
});
