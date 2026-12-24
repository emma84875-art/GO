// Integration tests for the pooled driver adapter against a disposable PostgreSQL database with verified TLS.
// Runs only when PG_ADAPTER_INTEGRATION=1. The database name must contain "test"; the tests create and drop objects
// named pg_adapter_probe_* in it. Requires the psql client, used as the reference for text output.
//
// Environment (set by scripts/ci/verify-phase1.sh): PG* for the server, PGSSLMODE=verify-full, PGSSLROOTCERT or
// GO_PG_CA_CERT for the CA that signed the server certificate, and GO_TLS_WRONG_CA, a path to a different CA.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPgPool } from '../src/pg-runtime.ts';
import { pgExecutor } from '../src/pg-executor.ts';
import { LedgerDatabaseError } from '../../../packages/operations/src/sql-executor.ts';

const enabled = process.env.PG_ADAPTER_INTEGRATION === '1';
const skip = enabled ? false : 'set PG_ADAPTER_INTEGRATION=1 (scripts/ci/verify-phase1.sh does this)';
const database = process.env.PGDATABASE ?? '';
if (enabled && !database.includes('test')) {
  throw new Error('PGDATABASE must name a disposable database whose name contains "test"');
}

const pools: Array<{ end(): Promise<void> }> = [];
const main = enabled ? createPgPool(process.env) : null;
if (main) pools.push(main);
const run = (sql: string) => pgExecutor(main as Parameters<typeof pgExecutor>[0])(sql);

// The reference: psql with the same environment, unaligned and tuples-only, as the psql executor ran it.
function psqlText(sql: string): string {
  const result = spawnSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: sql, encoding: 'utf8', env: process.env,
  });
  if (result.status !== 0) throw new Error(`reference psql failed with status ${result.status}`);
  return result.stdout.trim();
}

after(async () => {
  for (const pool of pools) await pool.end().catch(() => undefined);
});

describe('text output matches psql', { skip }, () => {
  test('scalars, NULL, booleans, numerics, bytea, JSON, dates and arrays print as psql prints them', async () => {
    const sql = `select 1, 'a|b', null::text, true, false, 1.50::numeric, 9007199254740993::bigint,
      '{"k":1,"n":[1,2]}'::jsonb, '{"k":2}'::json, '2026-12-23 10:00:00+00'::timestamptz, '2026-12-23'::date,
      array[1,2,3], array['x','y'], '\\xDEADBEEF'::bytea, 3.5::float8, 'it''s'::text, '2026-12-23 10:00:00'::timestamp;`;
    assert.equal(await run(sql), psqlText(sql));
  });

  test('several result sets and an empty result print as psql prints them', async () => {
    const sql = 'select 1; select 2 where false; select 3;';
    assert.equal(await run(sql), psqlText(sql));
    assert.equal(await run('select 1 where false'), '');
  });
});

describe('errors', { skip }, () => {
  test('a SQLSTATE from the server is the ledger code, and the message names no SQL', async () => {
    await assert.rejects(run(`select 'not a number'::int;`), (error: unknown) => {
      assert.ok(error instanceof LedgerDatabaseError);
      assert.equal(error.code, '22P02');
      assert.equal(error.message, 'Ledger database call failed (SQLSTATE 22P02).');
      return true;
    });
  });

  test('division by zero reports 22012', async () => {
    await assert.rejects(run('select 1/0;'), (error: unknown) => error instanceof LedgerDatabaseError && error.code === '22012');
  });

  test('a refused connection is database_error, with no SQLSTATE', async () => {
    const closed = createPgPool({ ...process.env, PGPORT: '1', GO_PG_CONNECT_TIMEOUT_MS: '1000' });
    pools.push(closed);
    await assert.rejects(pgExecutor(closed)('select 1'), (error: unknown) =>
      error instanceof LedgerDatabaseError && error.code === 'database_error');
  });
});

describe('transactions', { skip }, () => {
  test('a multi-statement call that fails part way leaves nothing behind (one implicit transaction)', async () => {
    await assert.rejects(run(`create table pg_adapter_probe_rollback (v int); insert into pg_adapter_probe_rollback values (1); select 1/0;`));
    assert.equal(await run(`select to_regclass('public.pg_adapter_probe_rollback') is null;`), 't');
  });

  test('an explicit transaction inside one call commits as a whole', async () => {
    await run(`begin; create table pg_adapter_probe_commit (v int); insert into pg_adapter_probe_commit values (7); commit;`);
    assert.equal(await run('select v from pg_adapter_probe_commit;'), '7');
    await run('drop table pg_adapter_probe_commit;');
  });
});

describe('pool recovery and timeouts', { skip }, () => {
  test('after a backend is terminated, the next call succeeds on a new connection', async () => {
    const pid = await run('select pg_backend_pid();');
    const killer = createPgPool({ ...process.env, GO_PG_POOL_MAX: '1' });
    pools.push(killer);
    await pgExecutor(killer)(`select pg_terminate_backend(${Number(pid)});`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await run('select 1;'), '1');
  });

  test('a statement longer than the configured timeout is cancelled with 57014', async () => {
    const slow = createPgPool({ ...process.env, GO_PG_STATEMENT_TIMEOUT_MS: '300' });
    pools.push(slow);
    await assert.rejects(pgExecutor(slow)('select pg_sleep(3);'), (error: unknown) =>
      error instanceof LedgerDatabaseError && error.code === '57014');
  });

  test('after the pool is ended, calls fail cleanly rather than hanging', async () => {
    const ended = createPgPool(process.env);
    await ended.end();
    await assert.rejects(pgExecutor(ended)('select 1'), (error: unknown) => error instanceof LedgerDatabaseError);
  });
});

describe('verified TLS', { skip }, () => {
  test('a CA that did not sign the server certificate is refused', async () => {
    const wrongCa = process.env.GO_TLS_WRONG_CA;
    if (!wrongCa) throw new Error('GO_TLS_WRONG_CA must name a CA file that did not sign the server');
    const pool = createPgPool({ ...process.env, PGSSLROOTCERT: wrongCa, GO_PG_CA_CERT: undefined, GO_PG_CONNECT_TIMEOUT_MS: '3000' });
    pools.push(pool);
    await assert.rejects(pgExecutor(pool)('select 1'), (error: unknown) => error instanceof LedgerDatabaseError && error.code === 'database_error');
  });

  test('a host name that is not in the certificate is refused', async () => {
    const pool = createPgPool({ ...process.env, PGHOST: '127.0.0.2', GO_PG_CONNECT_TIMEOUT_MS: '3000' });
    pools.push(pool);
    await assert.rejects(pgExecutor(pool)('select 1'), (error: unknown) => error instanceof LedgerDatabaseError);
  });

  test('the pool connection is encrypted (pg_stat_ssl reports ssl for the backend)', async () => {
    assert.equal(await run('select ssl from pg_stat_ssl where pid = pg_backend_pid();'), 't');
  });
});
