// Pure helpers for the PostgreSQL executor. They have no dependencies, so they can be tested without a database driver
// or a server. The pooled driver adapter converts its results with these functions, so the text that callers receive
// stays the same as the text the psql executor produced with `-A -t` (unaligned, tuples only).
import { LedgerDatabaseError } from './sql-executor.ts';

// One result set from a simple query. `command` is the command tag (for example 'SELECT 1', 'INSERT 0 1', 'DO').
// `rows` holds each field already converted to text, with null for SQL NULL. The driver must return text for every
// type (see the parser overrides in the adapter), so the values here match what psql printed.
export interface TextResult {
  readonly command: string;
  readonly rows: ReadonlyArray<ReadonlyArray<string | null>>;
}

// psql prints the rows of result sets that return rows, one line per row, fields separated by '|'. Commands that return
// no rows (INSERT, UPDATE, DO, SET) print nothing under `-q -t`, so they are skipped here. Output is trimmed, as the
// psql executor did.
export function formatResults(results: ReadonlyArray<TextResult>): string {
  const lines: string[] = [];
  for (const result of results) {
    if (!returnsRows(result.command)) continue;
    for (const row of result.rows) {
      lines.push(row.map((field) => field ?? '').join('|'));
    }
  }
  return lines.join('\n').trim();
}

// A command tag starts with the command word. A row-returning result is tagged SELECT (or WITH/VALUES/etc. report
// SELECT), so only SELECT tags are printed. Any other tag carries no rows for the caller.
function returnsRows(command: string): boolean {
  return /^SELECT\b/.test(command.trim());
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

// Maps a driver error to the ledger's error type, keeping the contract the psql executor had:
//   - an error with a SQLSTATE keeps it as the code, so a refusal can be told from an ambiguous failure;
//   - an error without one (for example a refused or dropped connection) becomes 'database_error', as before;
//   - the message never includes the SQL statement, the database's detail text or any connection setting.
export function ledgerErrorFrom(error: { readonly code?: unknown }): LedgerDatabaseError {
  const code = typeof error.code === 'string' && SQLSTATE.test(error.code) ? error.code : 'database_error';
  return new LedgerDatabaseError(code, `Ledger database call failed (SQLSTATE ${code}).`);
}

// Errors raised before a statement is sent (the pool could not start a client, or was already closed).
export function unavailableError(): LedgerDatabaseError {
  return new LedgerDatabaseError('database_unavailable', 'Ledger database is unavailable.');
}
