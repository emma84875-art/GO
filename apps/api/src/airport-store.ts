// Airport catalogue reads. Each method calls one database function that returns jsonb (see
// supabase/migrations/20261217000500_airport_catalogue.sql). The database decides what is commercial and how results rank.

import { countryCodesFor } from '../../../packages/airports/src/search-query.ts';
import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { litInt, lit } from './sql.ts';
import { runJsonStatement } from './json-store.ts';

export interface AirportRow {
  readonly iata?: string;
  readonly icao?: string | null;
  readonly name: string;
  readonly municipality: string | null;
  readonly countryCode: string;
  readonly regionCode?: string;
  readonly type?: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly timeZone: string | null;
  readonly commercial?: boolean;
  readonly score?: number;
}

export interface AirportSearchAnswer {
  readonly total: number;
  readonly results: readonly AirportRow[];
}

function textArray(values: readonly string[]): string {
  if (values.length === 0) return "array[]::text[]";
  return `array[${values.map(lit).join(', ')}]::text[]`;
}

export class AirportStore {
  private readonly sql: SqlExecutor;

  constructor(sql: SqlExecutor) {
    this.sql = sql;
  }

  // Ranks commercial airports for the query. `total` is the exact number of matches; `results` holds at most `limit`.
  async search(query: string, limit: number): Promise<AirportSearchAnswer> {
    const statement = `public.airport_search(${lit(query)}, ${textArray(countryCodesFor(query))}, ${litInt(limit)})`;
    const answer = await runJsonStatement(this.sql, statement);
    return normaliseAnswer(answer);
  }

  // Published airports (any classification) for IATA codes the caller already validated.
  async lookup(codes: readonly string[]): Promise<readonly AirportRow[]> {
    const answer = await runJsonStatement(this.sql, `public.airport_lookup(${textArray(codes)})`);
    return Array.isArray(answer) ? (answer as AirportRow[]) : [];
  }
}

function normaliseAnswer(answer: unknown): AirportSearchAnswer {
  const value = (answer ?? {}) as { total?: unknown; results?: unknown };
  const results = Array.isArray(value.results) ? (value.results as AirportRow[]) : [];
  const total = typeof value.total === 'number' ? value.total : Number(value.total ?? 0);
  return { total, results };
}
