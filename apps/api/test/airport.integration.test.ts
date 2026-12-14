// Airport search and lookup over HTTP, against a disposable database that holds the airport sample (real OurAirports rows,
// published by the importer). Runs only when API_INTEGRATION=1. The test asserts the codes the catalogue actually holds.

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';

import { loadApiConfig } from '../src/config.ts';
import { createApiServer } from '../src/app.ts';
import { psqlExecutor, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

const enabled = process.env.API_INTEGRATION === '1';
const ORIGIN = 'http://localhost:8080';

describe('GO airport search API against the database', { skip: !enabled && 'set API_INTEGRATION=1 with PG* variables for a disposable database' }, () => {
  let sql: SqlExecutor;
  let server: Server;
  let base: string;

  async function get(path: string): Promise<{ status: number; body: any }> {
    const response = await fetch(`${base}${path}`, { headers: { origin: ORIGIN } });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  }
  const search = (q: string, limit?: number) => get(`/api/airports/search?${new URLSearchParams({ q, ...(limit === undefined ? {} : { limit: String(limit) }) })}`);
  const codesOf = (body: any): string[] => body.results.map((row: { iata: string }) => row.iata);

  before(async () => {
    sql = psqlExecutor(process.env);
    const config = loadApiConfig({
      GO_ENVIRONMENT: 'development',
      API_ALLOWED_ORIGINS: ORIGIN,
      API_ALLOW_LOCAL_ORIGINS: 'true',
      API_HTTPS: 'false',
      API_JWT_SECRET: 'airport-integration-secret-of-at-least-32-characters',
      API_JWT_ISSUER: 'https://test.example/auth/v1',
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
  });

  test('a city, an airport name or a code finds its commercial airport first, across every region', async () => {
    const cases: [string, string][] = [
      ['Lagos', 'LOS'], ['Nairobi', 'NBO'], ['Johannesburg', 'JNB'], // Africa
      ['Frankfurt', 'FRA'], ['London', 'LHR'], ['Paris', 'CDG'], // Europe
      ['Tokyo', 'HND'], ['Singapore', 'SIN'], ['New Delhi', 'DEL'], ['Narita', 'NRT'], // Asia
      ['New York', 'JFK'], ['Los Angeles', 'LAX'], ['Toronto', 'YYZ'], // North America
      ['São Paulo', 'GRU'], ['Lima', 'LIM'], ['Buenos Aires', 'EZE'], // South America
      ['Sydney', 'SYD'], ['Melbourne', 'MEL'], ['Nadi', 'NAN'], // Oceania
      ['DXB', 'DXB'], ['heathrow', 'LHR'], ['DNMM', 'LOS'], // a code, an airport name and an ICAO code
    ];
    for (const [q, iata] of cases) {
      const answer = await search(q);
      assert.equal(answer.status, 200, q);
      assert.equal(answer.body.results[0]?.iata, iata, `${q} should rank ${iata} first, got ${codesOf(answer.body).join(',')}`);
    }
  });

  test('a country name lists its commercial airports, and a three-letter code never matches a country', async () => {
    const nigeria = await search('Nigeria');
    for (const code of ['LOS', 'ABV', 'KAN', 'PHC']) assert.ok(codesOf(nigeria.body).includes(code), `Nigeria lists ${code}`);
    const fra = await search('FRA');
    assert.equal(fra.body.results[0].iata, 'FRA');
    assert.ok(!codesOf(fra.body).includes('CDG'), 'FRA is not a France search');
    const fiji = await search('Fiji');
    assert.deepEqual(codesOf(fiji.body), ['NAN']);
  });

  test('the total is the real number of matches and the list says when it is shorter', async () => {
    const answer = await search('a', 2);
    assert.equal(answer.body.shown, 2);
    assert.equal(answer.body.results.length, 2);
    assert.ok(answer.body.total > 2, `total ${answer.body.total} is more than the list`);
    assert.equal(answer.body.truncated, true);
    const exact = await search('LOS');
    assert.equal(exact.body.truncated, false);
    assert.equal(exact.body.total, exact.body.shown);
  });

  test('heliports, seaplane bases and airports without scheduled service are never offered as destinations', async () => {
    for (const code of ['SPQ', 'WLR', 'CSE']) {
      const answer = await search(code);
      assert.equal(answer.status, 200);
      assert.equal(answer.body.total, 0, `${code} is not a commercial destination`);
    }
  });

  test('invalid searches are refused with field messages', async () => {
    assert.equal((await search('')).status, 422);
    assert.equal((await search('x'.repeat(61))).status, 422);
    assert.equal((await search('a', 51)).status, 422);
    assert.equal((await search('a', 0)).status, 422);
    assert.equal((await get('/api/airports/search?q=a%0Ab')).status, 422);
  });

  test('lookup names any IATA-coded airport and says whether it is commercial', async () => {
    const answer = await get('/api/airports/lookup?codes=SPQ,LOS,lhr');
    assert.equal(answer.status, 200);
    const byCode = Object.fromEntries(answer.body.airports.map((row: { iata: string; commercial: boolean }) => [row.iata, row]));
    assert.equal(byCode.SPQ.commercial, false);
    assert.equal(byCode.LOS.commercial, true);
    assert.equal(byCode.LOS.country.name, 'Nigeria');
    assert.equal((await get('/api/airports/lookup?codes=1AB')).status, 422);
    assert.equal((await get('/api/airports/lookup?codes=')).status, 422);
  });
});
