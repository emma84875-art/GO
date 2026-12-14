// Airport routes for customer flight search (the airport picker) and for labels of airport codes the page already holds.
//
//   GET /api/airports/search?q=&limit=   public. 1 to 60 characters, limit 1 to 50 (default 20).
//                                        200 { status, query, total, shown, truncated, results[], source }
//   GET /api/airports/lookup?codes=      public. Up to 50 comma-separated IATA codes.
//                                        200 { status, airports[], source }
//   503 { status: 'unavailable' } when no airport catalogue has been published. The page then offers no suggestions.
//
// Only commercial airports appear in search results. Lookup may name any airport with an IATA code, and says whether it is
// commercial. Nothing here is invented: an empty list means the catalogue has no match.

import type { Route, RouteContext, RouteResult } from '../../../packages/http/src/server.ts';
import { countryName } from '../../../packages/core/src/countries.ts';
import { AirportStore, type AirportRow } from './airport-store.ts';
import { StoreRefusalError } from './json-store.ts';

export const AIRPORT_SEARCH_PATH = '/api/airports/search';
export const AIRPORT_LOOKUP_PATH = '/api/airports/lookup';
export const AIRPORT_SOURCE = 'OurAirports airports.csv (public domain)';
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;
const MAX_QUERY = 60;
const MAX_CODES = 50;

const json = (status: number, body: unknown): RouteResult => ({ status, body });

function present(row: AirportRow, commercial: boolean): Record<string, unknown> {
  return {
    iata: row.iata,
    icao: row.icao ?? null,
    name: row.name,
    municipality: row.municipality,
    country: { code: row.countryCode, name: countryName(row.countryCode) ?? row.countryCode },
    timeZone: row.timeZone,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    commercial,
  };
}

export function airportRoutes(deps: { store: AirportStore }): Route[] {
  const { store } = deps;

  const search = async (ctx: RouteContext): Promise<RouteResult> => {
    const q = (ctx.query.get('q') ?? '').trim();
    const limitRaw = ctx.query.get('limit');
    const limit = limitRaw === null || limitRaw === '' ? DEFAULT_LIMIT : Number(limitRaw);
    const errors: Record<string, string> = {};
    if (q.length < 1 || q.length > MAX_QUERY || /[\u0000-\u001f\u007f]/.test(q)) {
      errors.q = `Type between 1 and ${MAX_QUERY} characters with no control characters.`;
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      errors.limit = `The limit must be a whole number from 1 to ${MAX_LIMIT}.`;
    }
    if (Object.keys(errors).length > 0) return json(422, { status: 'invalid', errors });

    try {
      const answer = await store.search(q, limit);
      return json(200, {
        status: 'ok',
        query: q,
        total: answer.total,
        shown: answer.results.length,
        truncated: answer.total > answer.results.length,
        results: answer.results.map((row) => ({ ...present(row, true), type: row.type, score: row.score })),
        source: AIRPORT_SOURCE,
      });
    } catch (error) {
      if (error instanceof StoreRefusalError && error.refusal === 'catalogue_unavailable') {
        return json(503, { status: 'unavailable', message: 'Airport search is not available right now.' });
      }
      throw error;
    }
  };

  const lookup = async (ctx: RouteContext): Promise<RouteResult> => {
    const raw = (ctx.query.get('codes') ?? '').split(',').map((code) => code.trim().toUpperCase()).filter((code) => code !== '');
    if (raw.length === 0 || raw.length > MAX_CODES || raw.some((code) => !/^[A-Z]{3}$/.test(code))) {
      return json(422, { status: 'invalid', errors: { codes: `Give one to ${MAX_CODES} three-letter airport codes.` } });
    }
    try {
      const rows = await store.lookup([...new Set(raw)]);
      return json(200, {
        status: 'ok',
        airports: rows.map((row) => present(row, row.commercial === true)),
        source: AIRPORT_SOURCE,
      });
    } catch (error) {
      if (error instanceof StoreRefusalError && error.refusal === 'catalogue_unavailable') {
        return json(503, { status: 'unavailable', message: 'Airport details are not available right now.' });
      }
      throw error;
    }
  };

  return [
    { method: 'GET', path: AIRPORT_SEARCH_PATH, auth: 'public', crossSite: true, credentials: false, handler: search },
    { method: 'GET', path: AIRPORT_LOOKUP_PATH, auth: 'public', crossSite: true, credentials: false, handler: lookup },
  ];
}
