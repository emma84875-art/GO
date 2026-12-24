// Unit tests for the pooled executor's contract, with a fake pool. No database and no driver is needed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pgExecutor, textResultsOf, type Queryable } from '../src/pg-executor.ts';
import { LedgerDatabaseError } from '../../../packages/operations/src/sql-executor.ts';

function fakePool(respond: (text: string) => unknown): Queryable & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    query: async (config) => {
      calls.push(config.text);
      assert.equal(config.rowMode, 'array', 'rows must come back as arrays');
      return respond(config.text);
    },
  };
}

describe('pgExecutor', () => {
  test('a single SELECT returns its text, trimmed, with | between fields', async () => {
    const pool = fakePool(() => ({ command: 'SELECT', rows: [['a', 'b'], ['c', null]] }));
    assert.equal(await pgExecutor(pool)('select 1'), 'a|b\nc|');
  });

  test('a multi-statement call returns only the rows of the SELECT results, in order', async () => {
    const pool = fakePool(() => [
      { command: 'INSERT', rows: [] },
      { command: 'SELECT', rows: [['first']] },
      { command: 'DO', rows: [] },
      { command: 'SELECT', rows: [['second']] },
    ]);
    assert.equal(await pgExecutor(pool)('insert ...; select ...; do ...; select ...'), 'first\nsecond');
  });

  test('the SQL is sent as given, with no parameters', async () => {
    const pool = fakePool(() => ({ command: 'SELECT', rows: [['ok']] }));
    await pgExecutor(pool)("select 'x'");
    assert.deepEqual(pool.calls, ["select 'x'"]);
  });

  test('a database error keeps its SQLSTATE and never carries the statement or the driver message', async () => {
    const pool: Queryable = {
      query: async () => {
        throw Object.assign(new Error('new row violates check constraint "x" for select secret_table'), { code: '23514' });
      },
    };
    await assert.rejects(pgExecutor(pool)('select 1'), (error: unknown) => {
      assert.ok(error instanceof LedgerDatabaseError);
      assert.equal(error.code, '23514');
      assert.equal(error.message, 'Ledger database call failed (SQLSTATE 23514).');
      assert.ok(!/secret_table/.test(error.message));
      return true;
    });
  });

  test('a connection failure without a SQLSTATE becomes database_error', async () => {
    const pool: Queryable = { query: async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); } };
    await assert.rejects(pgExecutor(pool)('select 1'), (error: unknown) =>
      error instanceof LedgerDatabaseError && error.code === 'database_error');
  });

  test('textResultsOf accepts a single result and a list of results', () => {
    assert.deepEqual(textResultsOf({ command: 'SELECT', rows: [['1']] }), [{ command: 'SELECT', rows: [['1']] }]);
    assert.equal(textResultsOf([{ command: 'DO', rows: [] }]).length, 1);
  });
});

// Authentication failure (SQLSTATE 28P01). Under psql, FATAL lines (including password failures) were not ERROR lines, so
// the executor reported 'database_error'. The pooled driver reports the server's code. Both must stay invisible to clients:
// the route layer maps only refusal codes, and everything else becomes a generic 500.
describe('authentication failure', () => {
  test('a password failure keeps its code, and the message names neither the password nor the host', async () => {
    const pool = fakePool(() => { throw Object.assign(new Error('password authentication failed for user "postgres"'), { code: '28P01' }); });
    await assert.rejects(pgExecutor(pool)('select 1;'), (error: unknown) => {
      assert.ok(error instanceof LedgerDatabaseError);
      assert.equal(error.code, '28P01');
      assert.doesNotMatch(error.message, /password|postgres/);
      return true;
    });
  });

  test('a connection that fails without a SQLSTATE is database_error', async () => {
    const pool = fakePool(() => { throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' }); });
    await assert.rejects(pgExecutor(pool)('select 1;'), (error: unknown) => error instanceof LedgerDatabaseError && error.code === 'database_error');
  });

  test('a 28P01 is not a refusal: the store maps only known refusal codes, so the request becomes a generic 500', async () => {
    const { runJsonStatement } = await import('../src/json-store.ts');
    const { StoreRefusalError } = await import('../src/json-store.ts');
    const pool = fakePool(() => { throw Object.assign(new Error('auth failed'), { code: '28P01' }); });
    await assert.rejects(runJsonStatement(pgExecutor(pool), 'public.anything()'), (error: unknown) =>
      error instanceof LedgerDatabaseError && !(error instanceof StoreRefusalError));
  });
});
