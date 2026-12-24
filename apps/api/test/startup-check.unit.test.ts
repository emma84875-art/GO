// The start-up database check, with a fake executor. The real database cases run in CI (scripts/ci/verify-phase1.sh).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyDatabase, StartupCheckError } from '../src/startup-check.ts';
import { LedgerDatabaseError } from '../../../packages/operations/src/sql-executor.ts';

const PASSWORD = 'hunter2-not-a-real-password';

describe('verifyDatabase', () => {
  test('a database that answers 1 passes, and exactly one read-only statement is sent', async () => {
    const sent: string[] = [];
    await verifyDatabase(async (sql) => { sent.push(sql); return '1\n'; });
    assert.deepEqual(sent, ['select 1;']);
  });

  test('a wrong answer fails', async () => {
    await assert.rejects(verifyDatabase(async () => '0'), StartupCheckError);
  });

  test('invalid credentials fail with the SQLSTATE and no other detail', async () => {
    const failing = async () => { throw new LedgerDatabaseError('28P01', 'Ledger database call failed (SQLSTATE 28P01).'); };
    await assert.rejects(verifyDatabase(failing), (error: unknown) => {
      assert.ok(error instanceof StartupCheckError);
      assert.match(error.message, /SQLSTATE 28P01/);
      assert.doesNotMatch(error.message, new RegExp(PASSWORD));
      return true;
    });
  });

  test('an unavailable database fails with a connection category, and no host or driver text', async () => {
    const failing = async () => { throw new LedgerDatabaseError('database_error', 'Ledger database call failed (SQLSTATE database_error).'); };
    await assert.rejects(verifyDatabase(failing), (error: unknown) => {
      assert.ok(error instanceof StartupCheckError);
      assert.match(error.message, /no SQLSTATE/);
      assert.doesNotMatch(error.message, /10\.|pooler|supabase/);
      return true;
    });
  });
});
