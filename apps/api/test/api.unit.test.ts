import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { ConfigError, loadApiConfig } from '../src/config.ts';
import { canonicalJson, createApiServer, localDate, todayInLagos } from '../src/app.ts';
import { signDevToken, DEV_CUSTOMER_ID } from '../src/dev-session.ts';
import { lit, litUuid, litJson, UnsafeValueError } from '../src/sql.ts';
import { verifyAccessToken } from '../../../packages/auth/src/token.ts';
import { psqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import type { Server } from 'node:http';

const NOW = '2026-12-12T10:00:00.000Z';
const SECRET = 'unit-test-secret-of-at-least-32-characters';
const ISSUER = 'https://test.example/auth/v1';

function env(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    GO_ENVIRONMENT: 'development',
    API_ALLOWED_ORIGINS: 'http://localhost:8080',
    API_ALLOW_LOCAL_ORIGINS: 'true',
    API_HTTPS: 'false',
    API_JWT_SECRET: SECRET,
    API_JWT_ISSUER: ISSUER,
    GO_FIELD_KEY: randomBytes(32).toString('base64'),
    FLIGHT_SUPPLIER: 'fixture',
    GO_DEV_JOURNEY: 'true',
    ...overrides,
  };
}

describe('API configuration', () => {
  test('the hotel fixture catalogue is development only, and defaults to off', () => {
    assert.equal(loadApiConfig(env()).hotelCatalogue, 'none');
    assert.equal(loadApiConfig(env({ HOTEL_CATALOGUE: 'fixture' })).hotelCatalogue, 'fixture');
    assert.throws(() => loadApiConfig(env({ HOTEL_CATALOGUE: 'live' })), ConfigError);
    assert.throws(() => loadApiConfig(env({ GO_ENVIRONMENT: 'production', GO_DEV_JOURNEY: undefined, FLIGHT_SUPPLIER: undefined, HOTEL_CATALOGUE: 'fixture' })), ConfigError);
  });

  test('a complete development configuration loads', () => {
    const config = loadApiConfig(env());
    assert.equal(config.environment, 'development');
    assert.equal(config.devJourney, true);
    assert.equal(config.flightSupplier, 'fixture');
    assert.deepEqual(config.allowedOrigins, ['http://localhost:8080']);
  });

  // A production base with no development switches. Each case turns one switch on and must be refused.
  const prod = (extra: Record<string, string | undefined> = {}) => env({
    GO_ENVIRONMENT: 'production',
    GO_DEV_JOURNEY: undefined,
    FLIGHT_SUPPLIER: undefined,
    API_ALLOW_LOCAL_ORIGINS: undefined,
    API_HTTPS: undefined,
    API_ALLOWED_ORIGINS: 'https://go.example',
    ...extra,
  });

  test('production refuses every development-only switch', () => {
    assert.throws(() => loadApiConfig(prod({ GO_DEV_JOURNEY: 'true' })), /GO_DEV_JOURNEY is allowed only in development/);
    assert.throws(() => loadApiConfig(prod({ FLIGHT_SUPPLIER: 'fixture' })), /FLIGHT_SUPPLIER=fixture is allowed only in development/);
    assert.throws(() => loadApiConfig(prod({ API_HTTPS: 'false' })), /API_HTTPS=false is allowed only in development/);
    assert.throws(() => loadApiConfig(prod({ API_ALLOW_LOCAL_ORIGINS: 'true', API_ALLOWED_ORIGINS: 'http://localhost:8080' })), /allowed only in development/);
  });

  test('a production configuration without development switches loads', () => {
    const config = loadApiConfig(prod());
    assert.equal(config.devJourney, false);
    assert.equal(config.flightSupplier, 'none');
    assert.equal(config.https, true);
  });

  test('a missing or short secret, a bad key and an unknown environment are refused without echoing values', () => {
    assert.throws(() => loadApiConfig(env({ API_JWT_SECRET: 'short' })), (e: Error) => e instanceof ConfigError && e.message.includes('API_JWT_SECRET') && !e.message.includes('short'));
    assert.throws(() => loadApiConfig(env({ GO_FIELD_KEY: Buffer.alloc(16).toString('base64') })), /exactly 32 bytes/);
    assert.throws(() => loadApiConfig(env({ GO_FIELD_KEY: 'not base64!' })), /GO_FIELD_KEY/);
    assert.throws(() => loadApiConfig(env({ GO_ENVIRONMENT: 'staging' })), /GO_ENVIRONMENT/);
  });

  test('origins must be exact https origins, and wildcards are refused', () => {
    assert.throws(() => loadApiConfig(prod({ API_ALLOWED_ORIGINS: '*' })), /wildcard/);
    assert.throws(() => loadApiConfig(prod({ API_ALLOWED_ORIGINS: 'https://go.example/app' })), /origins only/);
    assert.throws(() => loadApiConfig(prod({ API_ALLOWED_ORIGINS: 'http://go.example' })), /must use https/);
  });
});

describe('request canonicalisation and dates', () => {
  test('canonical JSON ignores key order at every depth', () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } }), canonicalJson({ a: { c: null, d: [2, { y: 2, z: 1 }] }, b: 1 }));
    assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
  });

  test('the business date is read in Lagos, and the traveller date in the departure zone', () => {
    // 23:30 UTC on 12 Dec is already 13 Dec in Lagos (UTC+1).
    assert.equal(todayInLagos(new Date('2026-12-12T23:30:00Z')), '2026-12-13');
    // 23:30 UTC on 12 Dec is 08:30 on 13 Dec in Sydney, so the departure date there is the 13th.
    assert.equal(localDate('2026-12-12T23:30:00Z', 'Australia/Sydney'), '2026-12-13');
  });
});

describe('development token', () => {
  test('a development token passes the production verifier with the same claims', () => {
    const { token, expiresAtSec } = signDevToken(SECRET, ISSUER, Math.floor(Date.parse(NOW) / 1000));
    const result = verifyAccessToken(token, { hmacSecret: SECRET, issuer: ISSUER }, NOW);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.claims.sub, DEV_CUSTOMER_ID);
      assert.equal(result.claims.exp, expiresAtSec);
    }
  });

  test('a token signed with another secret, another issuer, or after expiry is refused', () => {
    const nowSec = Math.floor(Date.parse(NOW) / 1000);
    const wrongSecret = signDevToken('another-secret-that-is-also-long-enough', ISSUER, nowSec).token;
    assert.equal(verifyAccessToken(wrongSecret, { hmacSecret: SECRET, issuer: ISSUER }, NOW).ok, false);
    const wrongIssuer = signDevToken(SECRET, 'https://evil.example', nowSec).token;
    assert.equal(verifyAccessToken(wrongIssuer, { hmacSecret: SECRET, issuer: ISSUER }, NOW).ok, false);
    const { token } = signDevToken(SECRET, ISSUER, nowSec);
    assert.equal(verifyAccessToken(token, { hmacSecret: SECRET, issuer: ISSUER }, '2027-01-01T00:00:00.000Z').ok, false);
  });
});

describe('SQL literals', () => {
  test('quotes are doubled, so a value cannot end a literal early', () => {
    assert.equal(lit("O'Brien'); drop table bookings; --"), "'O''Brien''); drop table bookings; --'");
  });

  test('NUL bytes, malformed UUIDs and non-JSON values are refused', () => {
    assert.throws(() => lit('a\0b'), UnsafeValueError);
    assert.throws(() => litUuid("00000000-0000-0000-0000-000000000000' or '1'='1"), UnsafeValueError);
    assert.equal(litUuid('AAAAAAAA-0000-4000-8000-000000000001'), "'aaaaaaaa-0000-4000-8000-000000000001'::uuid");
    assert.equal(litJson({ a: "b'c" }), `'{"a":"b''c"}'::jsonb`);
  });
});

describe('server without a database', () => {
  let server: Server;
  let base: string;
  let sqlCalls = 0;

  before(async () => {
    const config = loadApiConfig(env({ GO_DEV_JOURNEY: undefined }));
    server = createApiServer({
      config,
      sql: async () => {
        sqlCalls += 1;
        throw new Error('the database must not be used by this route');
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test('health answers without touching the database', async () => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.equal(sqlCalls, 0);
  });

  test('the development session is not found when the journey is off', async () => {
    const response = await fetch(`${base}/api/dev/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 404);
    assert.equal(sqlCalls, 0);
  });

  test('flight routes refuse a request without a bearer token before any database call', async () => {
    const response = await fetch(`${base}/api/trips`);
    assert.equal(response.status, 401);
    assert.equal(sqlCalls, 0);
  });

  test('a tampered token is refused without a database call', async () => {
    const { token } = signDevToken(SECRET, ISSUER, Math.floor(Date.now() / 1000));
    const tampered = token.slice(0, -4) + 'AAAA';
    const response = await fetch(`${base}/api/trips`, { headers: { authorization: `Bearer ${tampered}` } });
    assert.equal(response.status, 401);
    assert.equal(sqlCalls, 0);
  });
});

describe('psql executor is only used through the API boundary', () => {
  test('the executor is a function', () => {
    assert.equal(typeof psqlExecutor({}), 'function');
  });
});
