// API integration checks against a disposable PostgreSQL database built from every migration. Runs only when
// API_INTEGRATION=1, so the unit suite never needs a database. The test runner (scripts/test-db.sh) builds the database.
// The customers below are fictional rows created in that database.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { loadApiConfig } from '../src/config.ts';
import { createApiServer, todayInLagos } from '../src/app.ts';
import { FlightStore } from '../src/flight-store.ts';
import { runExpiryUntilIdle } from '../src/expire-worker.ts';
import { psqlExecutor, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { MockFlightSupplier } from '../../../packages/flights/src/adapters/mock.ts';
import { parseSearchInput } from '../../../packages/flights/src/search-input.ts';
import { toSupplierRequest } from '../../../packages/flights/src/search.ts';

const enabled = process.env.API_INTEGRATION === '1';
const SECRET = 'integration-secret-of-at-least-32-characters';
const ISSUER = 'https://test.example/auth/v1';
const ORIGIN = 'http://localhost:8080';

function sign(sub: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub, aud: 'authenticated', role: 'authenticated', iss: ISSUER, iat: nowSec, exp: nowSec + 3600, aal: 'aal1' })).toString('base64url');
  return `${header}.${payload}.${createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url')}`;
}

function departureInThirtyDays(): string {
  const d = new Date(`${todayInLagos(new Date())}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 30);
  return d.toISOString().slice(0, 10);
}

describe('GO API against the database', { skip: !enabled && 'set API_INTEGRATION=1 with PG* variables for a disposable database' }, () => {
  let sql: SqlExecutor;
  let store: FlightStore;
  let server: Server;
  let base: string;
  const alice = randomUUID();
  const bob = randomUUID();
  const search = {
    tripType: 'one_way',
    origin: 'LOS',
    destination: 'LHR',
    departureDate: departureInThirtyDays(),
    passengers: { adults: 2, children: 0, infants: 0 },
    cabin: 'economy',
    displayCurrency: 'NGN',
  };
  let offerId = '';

  async function call(method: string, path: string, options: { token?: string; key?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json' };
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

  before(async () => {
    sql = psqlExecutor(process.env);
    store = new FlightStore(sql);
    for (const id of [alice, bob]) {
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
      FLIGHT_SUPPLIER: 'fixture',
      GO_DEV_JOURNEY: 'true',
    });
    server = createApiServer({ config, sql });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;

    const parsed = parseSearchInput(search);
    if (!parsed.ok) throw new Error('test search is invalid');
    const offers = await new MockFlightSupplier().search(toSupplierRequest(parsed.input, todayInLagos(new Date())));
    offerId = offers[0]?.id ?? '';
    if (offerId === '') throw new Error('the fixture has no offer for the test route');
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const passengers = [
    { type: 'adult', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-04' },
    { type: 'adult', firstName: 'Chidi', lastName: 'Okafor', dateOfBirth: '1988-11-20' },
  ];

  test('the development session issues a token the API accepts, and a missing token is refused', async () => {
    const session = await call('POST', '/api/dev/session', { body: {} });
    assert.equal(session.status, 200);
    assert.equal(session.body.development, true);
    const trips = await call('GET', '/api/trips', { token: session.body.accessToken });
    assert.equal(trips.status, 200);
    assert.equal((await call('GET', '/api/trips')).status, 401);
    assert.equal((await call('GET', '/api/trips', { token: sign(randomUUID()).slice(0, -3) + 'AAA' })).status, 401);
  });

  test('a quote needs an idempotency key and a valid search, and never trusts a client price', async () => {
    assert.equal((await call('POST', '/api/flights/quotes', { token: sign(alice), body: { search, offerId } })).status, 400);
    const invalid = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-bad-0001', body: { search: { ...search, origin: 'LONDON' }, offerId } });
    assert.equal(invalid.status, 422);
    const unknownOffer = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-bad-0002', body: { search, offerId: 'fixture_nope' } });
    assert.equal(unknownOffer.status, 409);
    // A client-supplied price in the body is ignored: the quote is priced from the server's own fixture offer.
    const withPrice = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-price-0001', body: { search, offerId, displayPrice: { amountMinor: 1, currency: 'NGN' } } });
    assert.equal(withPrice.status, 201);
    assert.notEqual(withPrice.body.quote.amountMinor, 1);
  });

  let quoteId = '';
  test('a valid quote is held for 15 minutes, labelled as a fixture, and shows an unconfirmed tax line', async () => {
    const created = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-alice-0001', body: { search, offerId } });
    assert.equal(created.status, 201);
    assert.equal(created.body.status, 'held');
    quoteId = created.body.quote.id;
    const minutes = (Date.parse(created.body.quote.expiresAtUtc) - Date.now()) / 60000;
    assert.ok(minutes > 14 && minutes <= 15.1, `expected about 15 minutes, got ${minutes}`);
    assert.equal(created.body.quote.source.isFixture, true);
    assert.equal(created.body.quote.source.label, 'Development fixture');
    assert.ok(created.body.quote.breakdown.lines.some((line: any) => line.value === 'Not confirmed by the airline'));
    assert.equal(created.body.quote.passengerMix.adults, 2);
  });

  test('repeating the same request replays the same quote, and reusing the key for another request conflicts', async () => {
    const again = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-alice-0001', body: { search, offerId } });
    assert.equal(again.status, 200);
    assert.equal(again.body.quote.id, quoteId);
    const conflict = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-alice-0001', body: { search, offerId, note: 'same offer, different request' } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.status, 'idempotency_conflict');
  });

  test('simultaneous identical requests create exactly one hold', async () => {
    const key = 'quote-race-0001';
    const results = await Promise.all(Array.from({ length: 6 }, () =>
      call('POST', '/api/flights/quotes', { token: sign(bob), key, body: { search, offerId } })));
    const ids = new Set(results.map((r) => r.body.quote.id));
    assert.equal(ids.size, 1);
    assert.ok(results.every((r) => r.status === 200 || r.status === 201));
    const holds = await sql(`select count(*) from public.application_holds where user_id = '${bob}' and offer_ref = '${offerId}';`);
    assert.equal(holds.trim(), '1');
  });

  test('another customer cannot read, book or see the quote', async () => {
    assert.equal((await call('GET', `/api/flights/quote?id=${quoteId}`, { token: sign(bob) })).status, 404);
    const booking = await call('POST', '/api/flights/bookings', {
      token: sign(bob), key: 'book-bob-0001', body: { quoteId, passengers },
    });
    assert.equal(booking.status, 404);
  });

  let bookingId = '';
  test('passengers must match the quote and their ages on the travel date', async () => {
    const wrongCount = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0000', body: { quoteId, passengers: passengers.slice(0, 1) } });
    assert.equal(wrongCount.status, 422);
    const wrongType = await call('POST', '/api/flights/bookings', {
      token: sign(alice), key: 'book-alice-0001',
      body: { quoteId, passengers: [passengers[0], { ...passengers[1], type: 'child' }] },
    });
    assert.equal(wrongType.status, 422);
  });

  test('a valid booking is created as quoted, with names stored sealed and shown only to its owner', async () => {
    const created = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0002', body: { quoteId, passengers } });
    assert.equal(created.status, 201);
    assert.equal(created.body.booking.status, 'quoted');
    assert.equal(created.body.booking.airlineConfirmation, 'not_confirmed');
    assert.equal(created.body.booking.tickets, 'not_issued');
    assert.deepEqual(created.body.booking.passengers.map((p: any) => p.firstName), ['Ada', 'Chidi']);
    bookingId = created.body.booking.id;

    const stored = await sql(`select first_name_sealed from public.booking_passengers where booking_id = '${bookingId}' order by position;`);
    assert.ok(!stored.includes('Okafor'), 'a passenger name must not be stored in plain text');
    assert.ok(stored.split('\n').every((line) => line.startsWith('v1.')));
  });

  test('replaying the booking returns it, and a second booking from the same quote is refused', async () => {
    const replay = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0002', body: { quoteId, passengers } });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.booking.id, bookingId);
    const second = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0003', body: { quoteId, passengers } });
    assert.equal(second.status, 409);
    assert.equal(second.body.status, 'quote_used');
  });

  test('trips list the owner\'s bookings without names, and other customers see none', async () => {
    const mine = await call('GET', '/api/trips', { token: sign(alice) });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.trips.length, 1);
    assert.equal(mine.body.trips[0].passengers, undefined);
    assert.equal(mine.body.trips[0].passengerCount, 2);
    const theirs = await call('GET', '/api/trips', { token: sign(bob) });
    assert.equal(theirs.body.trips.length, 0);
    assert.equal((await call('GET', `/api/trip?id=${bookingId}`, { token: sign(bob) })).status, 404);
    const detail = await call('GET', `/api/trip?id=${bookingId}`, { token: sign(alice) });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.trip.passengers[0].lastName, 'Okafor');
  });

  test('an expired hold cannot be booked, even before the expiry worker runs', async () => {
    const created = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-alice-0009', body: { search, offerId } });
    const lapsedId = created.body.quote.id;
    await sql(`set session_replication_role = replica; update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute' where id = '${lapsedId}';`);
    const refused = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0009', body: { quoteId: lapsedId, passengers } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.status, 'hold_expired');
  });

  test('the expiry worker expires a quoted booking whose hold has passed, and the trip says so', async () => {
    const created = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-alice-0010', body: { search, offerId } });
    const booked = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-alice-0010', body: { quoteId: created.body.quote.id, passengers } });
    assert.equal(booked.status, 201);
    const id = booked.body.booking.id;
    await sql(`set session_replication_role = replica; update public.bookings set hold_expires_at = now() - interval '1 minute' where id = '${id}';`);

    const summary = await runExpiryUntilIdle(store);
    assert.ok(summary.bookingsExpired >= 1);
    const detail = await call('GET', `/api/trip?id=${id}`, { token: sign(alice) });
    assert.equal(detail.body.trip.status, 'expired');
    assert.equal(detail.body.trip.payment, 'not_taken');
  });

  test('a booking still inside its window is not expired by the worker', async () => {
    const liveStatus = await sql(`select booking_status from public.bookings where id = '${bookingId}';`);
    assert.equal(liveStatus.trim(), 'quoted');
  });

  test('a held booking can be cancelled by its owner only, the cancel is repeatable, and the quote cannot be booked again', async () => {
    const quote = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-cancel-0001', body: { search, offerId } });
    assert.equal(quote.status, 201);
    const cancelQuote = quote.body.quote.id;
    const booked = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-cancel-0001', body: { quoteId: cancelQuote, passengers } });
    assert.equal(booked.status, 201);
    const cancelId = booked.body.booking.id;

    const byBob = await call('POST', '/api/flights/bookings/cancel', { token: sign(bob), body: { bookingId: cancelId } });
    assert.equal(byBob.status, 404);
    const stillHeld = await sql(`select booking_status from public.bookings where id = '${cancelId}';`);
    assert.equal(stillHeld.trim(), 'quoted');

    const cancelled = await call('POST', '/api/flights/bookings/cancel', { token: sign(alice), body: { bookingId: cancelId } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.trip.status, 'cancelled');
    assert.equal(cancelled.body.trip.payment, 'not_taken');
    assert.equal(cancelled.body.trip.airlineConfirmation, 'not_confirmed');

    const repeated = await call('POST', '/api/flights/bookings/cancel', { token: sign(alice), body: { bookingId: cancelId } });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body.trip.status, 'cancelled');

    const rebook = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-cancel-0002', body: { quoteId: cancelQuote, passengers } });
    assert.equal(rebook.status, 409);
    assert.equal(rebook.body.status, 'quote_used');

    const invalid = await call('POST', '/api/flights/bookings/cancel', { token: sign(alice), body: { bookingId: 'not-a-uuid' } });
    assert.equal(invalid.status, 422);
  });

  test('a booking whose hold has passed to expired cannot be cancelled', async () => {
    const quote = await call('POST', '/api/flights/quotes', { token: sign(alice), key: 'quote-cancel-0002', body: { search, offerId } });
    const booked = await call('POST', '/api/flights/bookings', { token: sign(alice), key: 'book-cancel-0003', body: { quoteId: quote.body.quote.id, passengers } });
    const expiredId = booked.body.booking.id;
    await sql(`set session_replication_role = replica; update public.bookings set hold_expires_at = now() - interval '1 minute', booking_status = 'expired', status_reason = 'Expired for test' where id = '${expiredId}';`);
    const refused = await call('POST', '/api/flights/bookings/cancel', { token: sign(alice), body: { bookingId: expiredId } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.status, 'not_cancellable');
  });
});
