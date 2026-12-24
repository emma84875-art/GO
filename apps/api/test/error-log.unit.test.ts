// What reaches the logs for an unexpected 5xx, and what the route layer does with unexpected errors. No database is needed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { internalErrorLogger, safeErrorFields } from '../src/error-log.ts';
import { refusalResponse } from '../src/http-refusals.ts';
import { StoreRefusalError } from '../src/json-store.ts';
import { LedgerDatabaseError } from '../../../packages/operations/src/sql-executor.ts';

const SECRET_PASSWORD = 'hunter2-not-a-real-password';
const SECRET_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzZWNyZXQifQ.c2VjcmV0';
const SECRET_SQL = 'select * from public.passengers where passport_number = 123456789';
const SECRET_URL = 'postgres://postgres.abc:' + SECRET_PASSWORD + '@aws-0-eu-west-2.pooler.supabase.test:5432/postgres';
const SECRET_NAME = 'Jane Passenger';
const REQUEST_ID = '11111111-2222-4333-8444-555555555555';

// Errors whose messages carry every kind of sensitive text the driver or a handler could produce.
function leakyError(): Error {
  return Object.assign(new Error(`password authentication failed: ${SECRET_PASSWORD} ${SECRET_TOKEN} ${SECRET_SQL} ${SECRET_URL} ${SECRET_NAME}`), {
    code: '28P01',
    stack: `Error: ${SECRET_SQL}\n    at ${SECRET_URL}`,
  });
}

function logLines(error: unknown): string[] {
  const lines: string[] = [];
  internalErrorLogger((line) => lines.push(line))({ requestId: REQUEST_ID, error });
  return lines;
}

describe('the 5xx log line', () => {
  test('a database failure logs its SQLSTATE and the correlation ID, and nothing sensitive', () => {
    const error = new LedgerDatabaseError('28P01', `Ledger database call failed (SQLSTATE 28P01).`);
    const [line] = logLines(error);
    const fields = JSON.parse(line ?? '{}') as Record<string, unknown>;
    assert.equal(fields.event, 'http_5xx');
    assert.equal(fields.status, 500);
    assert.equal(fields.requestId, REQUEST_ID);
    assert.equal(fields.sqlstate, '28P01');
    assert.equal(fields.errorClass, 'LedgerDatabaseError');
  });

  test('a driver error with a message full of secrets logs only its class and SQLSTATE', () => {
    const [line] = logLines(leakyError());
    assert.ok(line !== undefined);
    for (const secret of [SECRET_PASSWORD, SECRET_TOKEN, SECRET_SQL, SECRET_URL, SECRET_NAME, 'passengers', 'postgres://', 'hunter2']) {
      assert.equal(line.includes(secret), false, `the log line must not contain: ${secret}`);
    }
    assert.equal(JSON.parse(line).sqlstate, '28P01');
  });

  test('a connection failure with a Node error code logs no code that is not a SQLSTATE or a fixed category', () => {
    const error = Object.assign(new Error('connect ECONNREFUSED 10.1.2.3:5432'), { code: 'ECONNREFUSED' });
    const [line] = logLines(error);
    assert.ok(line !== undefined);
    assert.equal(line.includes('10.1.2.3'), false);
    assert.equal(JSON.parse(line).sqlstate, undefined);
    assert.equal(JSON.parse(line).category, undefined);
  });

  test('a class name that is not an identifier is replaced, and a non-object error is never inspected', () => {
    const weird = Object.defineProperty(new Error('x'), 'constructor', { value: { name: 'Bad Name; drop table' } });
    assert.equal(safeErrorFields(weird).errorClass, 'unknown');
    assert.equal(safeErrorFields('a string containing a password').errorClass, 'non_object');
    assert.deepEqual(safeErrorFields(undefined), { errorClass: 'none' });
  });

  test('the logger writes no secret even when the sink receives an invalid route result (no error object)', () => {
    const [line] = logLines(undefined);
    assert.ok(line !== undefined);
    assert.equal(JSON.parse(line).errorClass, 'none');
  });
});

describe('unexpected errors are not turned into an answer before they are reported', () => {
  test('a non-refusal error is rethrown, so the server reports it (and answers its generic 500)', () => {
    assert.throws(() => refusalResponse(leakyError()), (thrown: unknown) => thrown instanceof Error && thrown.message.includes(SECRET_PASSWORD));
  });

  test('a store refusal still maps to its own answer', () => {
    assert.equal(refusalResponse(new StoreRefusalError('not_found')).status, 404);
  });
});
