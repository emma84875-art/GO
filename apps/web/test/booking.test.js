// Browser booking client, journey state and routes. The API is replaced by a fake fetch, so these tests prove what
// the page sends (bearer token, idempotency key, no cookies) and how it reads each refusal.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError, createApiClient } from '../src/js/api-client.js';
import { accessToken, hasDevSession, setDevSession, setTokenSource } from '../src/js/journey-state.js';
import { accessFor, parseRoute } from '../src/js/routes.js';

const BASE = 'http://localhost:3002';

function fakeFetch(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}

describe('API client', () => {
  it('sends the bearer token and idempotency key, and no cookies', async () => {
    const calls = [];
    const api = createApiClient({ baseUrl: BASE, getToken: () => 'tok', fetchImpl: fakeFetch(201, { status: 'held', quote: { id: 'q' } }, calls) });
    const result = await api.createQuote({ search: { tripType: 'one_way' }, offerId: 'o1', idempotencyKey: 'quote-abcdefgh' });
    assert.equal(result.quote.id, 'q');
    assert.equal(calls[0].url, `${BASE}/api/flights/quotes`);
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.credentials, 'omit');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
    assert.equal(calls[0].init.headers['Idempotency-Key'], 'quote-abcdefgh');
    assert.deepEqual(JSON.parse(calls[0].init.body), { search: { tripType: 'one_way' }, offerId: 'o1' });
  });

  it('sends nothing when no API address is configured', async () => {
    const calls = [];
    const api = createApiClient({ baseUrl: null, getToken: () => 'tok', fetchImpl: fakeFetch(200, {}, calls) });
    await assert.rejects(api.listTrips(), (error) => error instanceof ApiError && error.code === 'not_connected');
    assert.equal(calls.length, 0);
  });

  it('refuses to call a protected route without a session, and sends no request', async () => {
    const calls = [];
    const api = createApiClient({ baseUrl: BASE, getToken: () => null, fetchImpl: fakeFetch(200, {}, calls) });
    await assert.rejects(api.getTrip('a'), (error) => error.status === 401);
    assert.equal(calls.length, 0);
  });

  it('keeps the field errors the server returns', async () => {
    const api = createApiClient({ baseUrl: BASE, getToken: () => 't', fetchImpl: fakeFetch(422, { status: 'invalid', errors: { 'passengers.0.dateOfBirth': 'Enter a real date of birth.' } }) });
    await assert.rejects(api.createBooking({ quoteId: 'x', passengers: [], idempotencyKey: 'booking-abcdefgh' }), (error) => {
      assert.equal(error.status, 422);
      assert.equal(error.errors['passengers.0.dateOfBirth'], 'Enter a real date of birth.');
      return true;
    });
  });

  it('uses the server message for a known refusal, and fixed copy for a server error', async () => {
    const conflict = createApiClient({ baseUrl: BASE, getToken: () => 't', fetchImpl: fakeFetch(409, { status: 'hold_expired', message: 'Your price hold has ended. Search again for current prices.' }) });
    await assert.rejects(conflict.createBooking({ quoteId: 'x', passengers: [], idempotencyKey: 'booking-abcdefgh' }), (error) => {
      assert.equal(error.code, 'hold_expired');
      assert.equal(error.message, 'Your price hold has ended. Search again for current prices.');
      return true;
    });
    const broken = createApiClient({ baseUrl: BASE, getToken: () => 't', fetchImpl: fakeFetch(500, { error: 'internal_error', message: 'stack trace here' }) });
    await assert.rejects(broken.listTrips(), (error) => {
      assert.equal(error.message, 'Something went wrong on our side. Please try again.');
      return true;
    });
  });

  it('reports a network failure as a network error, not as a result', async () => {
    const api = createApiClient({ baseUrl: BASE, getToken: () => 't', fetchImpl: async () => { throw new TypeError('offline'); } });
    await assert.rejects(api.listTrips(), (error) => error.code === 'network' && error.status === 0);
  });
});

describe('journey state', () => {
  it('uses the development session only until it expires', () => {
    setTokenSource(() => null);
    setDevSession({ accessToken: 'dev-token', expiresAtUtc: new Date(Date.now() + 60_000).toISOString() });
    assert.equal(accessToken(), 'dev-token');
    assert.equal(hasDevSession(), true);
    setDevSession({ accessToken: 'old', expiresAtUtc: new Date(Date.now() - 1000).toISOString() });
    assert.equal(accessToken(), null);
    setDevSession(null);
    setTokenSource(() => 'supabase-token');
    assert.equal(accessToken(), 'supabase-token');
  });
});

describe('journey routes', () => {
  it('reads the trip id from the query', () => {
    assert.deepEqual(parseRoute('#/trip?id=0a1b'), { name: 'trip', params: { id: '0a1b' } });
    assert.equal(parseRoute('#/trips').name, 'trips');
    assert.equal(parseRoute('#/flights/review').name, 'flights/review');
  });

  it('shows the traveller and review steps without a session, and keeps trips behind sign-in', () => {
    assert.deepEqual(accessFor(parseRoute('#/flights/passengers'), null), { action: 'show' });
    assert.deepEqual(accessFor(parseRoute('#/flights/review'), null), { action: 'show' });
    assert.deepEqual(accessFor(parseRoute('#/trips'), null), { action: 'redirect', to: '#/sign-in' });
    assert.deepEqual(accessFor(parseRoute('#/trip?id=x'), null), { action: 'redirect', to: '#/sign-in' });
    assert.deepEqual(accessFor(parseRoute('#/trips'), { aal: 'aal1', role: 'customer', hasFactor: false }), { action: 'show' });
  });
});

// The build refuses the development journey and http origins in a production build.
import { buildModeFrom, connectSrcProblems, originFor, settingsFor } from '../../../scripts/build-web.mjs';

describe('production build rules for the booking journey', () => {
  const source = { DEVELOPMENT_JOURNEY: false, API_BASE_URL: null, FLIGHT_SEARCH_ENDPOINT: null };

  it('refuses the development journey in a production build', () => {
    assert.ok(settingsFor({ ...source, DEVELOPMENT_JOURNEY: true }, 'production', {}).error);
    assert.equal(settingsFor(source, 'production', {}).settings.DEVELOPMENT_JOURNEY, false);
  });

  it('reads the deployed API and search addresses from the environment in a production build', () => {
    const { settings } = settingsFor(source, 'production', { GO_API_BASE_URL: 'https://api.example.test', GO_FLIGHT_SEARCH_ENDPOINT: '' });
    assert.equal(settings.API_BASE_URL, 'https://api.example.test');
    assert.equal(settings.FLIGHT_SEARCH_ENDPOINT, null, 'a blank variable is unset');
    assert.equal(settingsFor(source, 'production', {}).settings.API_BASE_URL, null, 'nothing set means not connected');
  });

  it('refuses an http API address in a production build', () => {
    const { settings } = settingsFor(source, 'production', { GO_API_BASE_URL: 'http://api.example.test' });
    assert.deepEqual(originFor(settings.API_BASE_URL, 'API_BASE_URL', { development: false }).error !== undefined, true);
  });

  it('turns the development journey on only in a development build', () => {
    const { settings } = settingsFor(source, 'development', { GO_API_BASE_URL: 'http://localhost:3002' });
    assert.equal(settings.DEVELOPMENT_JOURNEY, true);
    assert.equal(settings.API_BASE_URL, 'http://localhost:3002');
    assert.equal(source.DEVELOPMENT_JOURNEY, false, 'the source settings are not changed');
  });

  it('allows https for the API, and http only on localhost in a development build', () => {
    assert.deepEqual(originFor('https://api.example.test', 'API_BASE_URL'), { origin: 'https://api.example.test' });
    assert.ok(originFor('http://api.example.test', 'API_BASE_URL').error);
    assert.ok(originFor('http://localhost:3002', 'API_BASE_URL').error);
    assert.deepEqual(originFor('http://localhost:3002', 'API_BASE_URL', { development: true }), { origin: 'http://localhost:3002' });
    assert.ok(originFor('http://api.example.test', 'API_BASE_URL', { development: true }).error);
  });

  it('keeps the CSP strict: localhost is allowed in connect-src only for a development build', () => {
    const html = `<meta content="default-src 'none'; connect-src 'self' http://localhost:3002;">`;
    assert.equal(connectSrcProblems(html, { development: true }).length, 0);
    assert.ok(connectSrcProblems(html).length > 0);
  });

  it('accepts only the known build modes', () => {
    assert.deepEqual(buildModeFrom({}), { mode: 'production' });
    assert.deepEqual(buildModeFrom({ GO_WEB_BUILD: 'development' }), { mode: 'development' });
    assert.ok(buildModeFrom({ GO_WEB_BUILD: 'staging' }).error);
  });
});
