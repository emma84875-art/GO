// The pooled PostgreSQL executor. It implements the SqlExecutor contract of packages/operations, so the ledger, the state
// layer and the routes do not change. It has no driver import: it works with any object that has a `query` method in the
// shape of node-postgres (see pg-runtime.ts for the real pool). That keeps it unit testable.
//
// Behaviour kept from the psql executor it replaces:
//   - the statement text is sent as given, with no parameters (Phase 2 converts the literal builders to bound parameters);
//   - the return value is the unaligned, tuples-only text (formatResults), trimmed;
//   - an error carries the SQLSTATE as `code`, or 'database_error' when there is none (ledgerErrorFrom).
//
// Atomic execution is the contract of this executor (see SqlExecutor in packages/operations/src/sql-executor.ts). A call
// with several statements runs as one implicit transaction under the simple query protocol, so a failure rolls back the
// earlier statements of that call too. This differs from the psql executor it replaced, which autocommitted each
// statement. That difference is intentional and tested (executor-compat.integration.test.ts).

import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { formatResults, ledgerErrorFrom, type TextResult } from '../../../packages/operations/src/sql-result-format.ts';

// The part of a node-postgres Pool or Client this executor uses. rowMode 'array' returns each row as an array of values.
export interface Queryable {
  query(config: { text: string; rowMode: 'array' }): Promise<unknown>;
}

// A simple query with several statements returns an array of results; one statement returns a single result.
export function textResultsOf(response: unknown): TextResult[] {
  const list = Array.isArray(response) ? response : [response];
  return list.map((result) => {
    const value = result as { command?: unknown; rows?: unknown };
    return {
      command: typeof value.command === 'string' ? value.command : '',
      rows: Array.isArray(value.rows) ? (value.rows as ReadonlyArray<ReadonlyArray<string | null>>) : [],
    };
  });
}

export function pgExecutor(pool: Queryable): SqlExecutor {
  return async (sql: string): Promise<string> => {
    let response: unknown;
    try {
      response = await pool.query({ text: sql, rowMode: 'array' });
    } catch (error) {
      // The driver's message can contain the statement or connection details. Only the code is kept.
      throw ledgerErrorFrom(error as { code?: unknown });
    }
    const results: TextResult[] = textResultsOf(response);
    return formatResults(results);
  };
}
