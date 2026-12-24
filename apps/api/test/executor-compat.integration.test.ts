// Compatibility between the old psql executor and the new pooled executor, on the same disposable database.
// Runs only when PG_ADAPTER_INTEGRATION=1 (scripts/ci/verify-phase1.sh). The database name must contain "test".
// Objects created here are named pg_adapter_probe_* or are the development customer, and are removed afterwards.
//
// Each test records a behaviour the two executors share (must be equal) or a difference that is known and accepted
// (asserted exactly, so any change to either side fails here and has to be reviewed).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPgPool } from '../src/pg-runtime.ts';
import { pgExecutor } from '../src/pg-executor.ts';
import { ensureDevCustomer, DEV_CUSTOMER_ID } from '../src/dev-session.ts';
import { LedgerDatabaseError, psqlExecutor, type SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

const enabled = process.env.PG_ADAPTER_INTEGRATION === '1';
const skip = enabled ? false : 'set PG_ADAPTER_INTEGRATION=1 (scripts/ci/verify-phase1.sh does this)';
const database = process.env.PGDATABASE ?? '';
if (enabled && !database.includes('test')) {
  throw new Error('PGDATABASE must name a disposable database whose name contains "test"');
}

const pool = enabled ? createPgPool(process.env) : null;
const newExecutor: SqlExecutor = enabled ? pgExecutor(pool as Parameters<typeof pgExecutor>[0]) : async () => '';
const oldExecutor: SqlExecutor = psqlExecutor(process.env);
const TABLE = 'public.pg_adapter_probe_compat';

async function rowCount(executor: SqlExecutor): Promise<number> {
  return Number((await executor(`select count(*) from ${TABLE};`)).trim());
}

async function resetTable(): Promise<void> {
  await newExecutor(`drop table if exists ${TABLE}; create table ${TABLE} (id int primary key);`);
}

before(async () => {
  if (enabled) await resetTable();
});

after(async () => {
  if (enabled) {
    await newExecutor(
      `drop table if exists ${TABLE};` +
        `delete from public.profiles where id = '${DEV_CUSTOMER_ID}';` +
        `delete from auth.users where id = '${DEV_CUSTOMER_ID}';` +
        `drop trigger if exists pg_adapter_probe_block_dev on public.profiles;` +
        `drop function if exists public.pg_adapter_probe_block_dev();`,
    ).catch(() => undefined);
  }
  await pool?.end().catch(() => undefined);
});

describe('single statements', { skip }, () => {
  test('a failing single statement gives the same SQLSTATE from both executors', async () => {
    for (const executor of [oldExecutor, newExecutor]) {
      await assert.rejects(executor('select 1/0;'), (error: unknown) => error instanceof LedgerDatabaseError && error.code === '22012');
    }
  });
});

describe('multi-statement calls: the known difference', { skip }, () => {
  test('psql keeps the statements before a failing one (autocommit per statement)', async () => {
    await resetTable();
    await assert.rejects(oldExecutor(`insert into ${TABLE} values (1); select 1/0;`), LedgerDatabaseError);
    assert.equal(await rowCount(newExecutor), 1);
  });

  test('the pooled executor rolls back the whole call, including statements before the failure', async () => {
    await resetTable();
    await assert.rejects(newExecutor(`insert into ${TABLE} values (1); select 1/0;`), LedgerDatabaseError);
    assert.equal(await rowCount(newExecutor), 0);
  });

  test('an explicit transaction inside one call commits as a whole in both executors', async () => {
    await resetTable();
    await oldExecutor(`begin; insert into ${TABLE} values (2); commit;`);
    assert.equal(await rowCount(newExecutor), 1);
    await newExecutor(`begin; insert into ${TABLE} values (3); commit;`);
    assert.equal(await rowCount(oldExecutor), 2);
  });

  test('an explicit transaction that fails part way leaves nothing in either executor', async () => {
    await resetTable();
    await assert.rejects(oldExecutor(`begin; insert into ${TABLE} values (4); select 1/0; commit;`), LedgerDatabaseError);
    assert.equal(await rowCount(newExecutor), 0);
    await assert.rejects(newExecutor(`begin; insert into ${TABLE} values (5); select 1/0; commit;`), LedgerDatabaseError);
    assert.equal(await rowCount(oldExecutor), 0);
  });
});

describe('development customer set-up (the one production multi-statement call)', { skip }, () => {
  const deleteDevCustomer = (executor: SqlExecutor) =>
    executor(`delete from public.profiles where id = '${DEV_CUSTOMER_ID}'; delete from auth.users where id = '${DEV_CUSTOMER_ID}';`);
  const devUserExists = async (executor: SqlExecutor) =>
    (await executor(`select count(*) from auth.users where id = '${DEV_CUSTOMER_ID}';`)).trim() === '1';

  test('both executors create the development customer, and a second call is a no-op', async () => {
    await deleteDevCustomer(newExecutor);
    await ensureDevCustomer(oldExecutor);
    await ensureDevCustomer(newExecutor);
    assert.equal(await devUserExists(newExecutor), true);
    assert.equal((await newExecutor(`select count(*) from public.profiles where id = '${DEV_CUSTOMER_ID}';`)).trim(), '1');
  });

  test('when the profile insert fails: psql keeps the auth row, the pooled executor keeps neither row', async () => {
    await deleteDevCustomer(newExecutor);
    await newExecutor(
      // Blocks only the statement's own profile insert (trigger depth 1). The profile that on_auth_user_created creates
      // when the auth row is inserted runs one trigger deeper (depth 2) and is allowed, so statement 1 succeeds and
      // statement 2 fails. That is the partial-call case this test is about.
      `create or replace function public.pg_adapter_probe_block_dev() returns trigger language plpgsql as $$
       begin if pg_trigger_depth() = 1 and new.id = '${DEV_CUSTOMER_ID}' then raise exception 'blocked for test'; end if; return new; end $$;` +
        `drop trigger if exists pg_adapter_probe_block_dev on public.profiles;` +
        `create trigger pg_adapter_probe_block_dev before insert on public.profiles for each row execute function public.pg_adapter_probe_block_dev();`,
    );
    try {
      await assert.rejects(ensureDevCustomer(oldExecutor), LedgerDatabaseError);
      assert.equal(await devUserExists(newExecutor), true, 'psql autocommits the auth row (statement 1) before the second statement fails');
      await deleteDevCustomer(newExecutor);
      await assert.rejects(ensureDevCustomer(newExecutor), LedgerDatabaseError);
      assert.equal(await devUserExists(newExecutor), false, 'the pooled executor rolls back the auth row with the failed call');
    } finally {
      await newExecutor(`drop trigger if exists pg_adapter_probe_block_dev on public.profiles; drop function if exists public.pg_adapter_probe_block_dev();`);
    }
  });
});
