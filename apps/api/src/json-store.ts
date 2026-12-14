// Shared persistence helpers for the GO API stores (flights and hotels). Each store method calls one database function
// that returns jsonb. Ownership, idempotency, holds, inventory and money decisions are made in the database; this module
// runs the statement, parses the answer and turns the database's refusal codes into outcomes the HTTP layer can state
// plainly. A refusal carries no customer data and no database text.

import { LedgerDatabaseError, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

export type StoreRefusal =
  | 'not_found' // no such quote, booking or room for this customer (never distinguishes "not yours" from "missing")
  | 'hold_expired' // the price hold ended before the booking was made
  | 'quote_used' // the quote already made a booking
  | 'not_cancellable' // the booking has moved past the quoted state, so it cannot be cancelled here
  | 'passenger_mismatch' // the passenger count does not match the quote
  | 'idempotency_conflict' // the key was reused with a different request
  | 'sold_out' // a hotel room or a vehicle is not free for the whole period
  | 'driver_ineligible' // a driver does not meet the rental's policy (the message names no person)
  | 'invalid_rental' // branch times, rental length, one-way or pickup rules are not met
  | 'catalogue_unavailable'; // no airport catalogue has been published yet

export class StoreRefusalError extends Error {
  readonly refusal: StoreRefusal;
  constructor(refusal: StoreRefusal) {
    super(refusal);
    this.name = 'StoreRefusalError';
    this.refusal = refusal;
  }
}

// SQLSTATE and GO codes raised by the database functions, mapped to refusals.
export const REFUSAL_CODES: Readonly<Record<string, StoreRefusal>> = {
  P0002: 'not_found',
  GO010: 'hold_expired',
  GO011: 'quote_used',
  GO012: 'passenger_mismatch',
  GO020: 'idempotency_conflict',
  GO030: 'not_cancellable',
  GO040: 'sold_out',
  GO050: 'driver_ineligible',
  GO060: 'invalid_rental',
  GO080: 'catalogue_unavailable',
};

// Runs `select <statement>;` and returns the parsed jsonb answer (null when the database returns nothing).
export async function runJsonStatement(sql: SqlExecutor, statement: string): Promise<unknown> {
  let out: string;
  try {
    out = await sql(`select ${statement};`);
  } catch (error) {
    if (error instanceof LedgerDatabaseError) {
      const refusal = REFUSAL_CODES[error.code];
      if (refusal !== undefined) throw new StoreRefusalError(refusal);
    }
    throw error;
  }
  if (out.trim() === '') return null;
  return JSON.parse(out) as unknown;
}
