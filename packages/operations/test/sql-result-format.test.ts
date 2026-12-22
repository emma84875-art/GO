// Tests for the database-free parts of the PostgreSQL executor: text formatting that matches psql -A -t, and mapping of
// driver errors to ledger error codes. No server or driver is needed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { formatResults, ledgerErrorFrom, unavailableError } from '../src/sql-result-format.ts';
import { LedgerDatabaseError } from '../src/sql-executor.ts';

describe('formatResults (matches psql -A -t)', () => {
  test('one row, one field prints the bare value', () => {
    assert.equal(formatResults([{ command: 'SELECT 1', rows: [['42']] }]), '42');
  });

  test('fields are separated by | and rows by newline', () => {
    const out = formatResults([{ command: 'SELECT 2', rows: [['a', 'b'], ['c', 'd']] }]);
    assert.equal(out, 'a|b\nc|d');
  });

  test('SQL NULL prints as an empty field, as psql does', () => {
    assert.equal(formatResults([{ command: 'SELECT 2', rows: [[null, 'x']] }]), '|x');
  });

  test('a row with only NULL prints an empty line, and the output is trimmed', () => {
    assert.equal(formatResults([{ command: 'SELECT 1', rows: [[null]] }]), '');
  });

  test('commands that return no rows print nothing', () => {
    const out = formatResults([
      { command: 'INSERT 0 1', rows: [] },
      { command: 'SELECT 1', rows: [['ok']] },
      { command: 'UPDATE 3', rows: [] },
    ]);
    assert.equal(out, 'ok');
  });

  test('several SELECT results print in order, one line per row', () => {
    const out = formatResults([
      { command: 'SELECT 1', rows: [['first']] },
      { command: 'SELECT 1', rows: [['second']] },
    ]);
    assert.equal(out, 'first\nsecond');
  });

  test('JSON text is passed through unchanged, so the caller can JSON.parse it', () => {
    const json = '{"decision":"begin","attempt_no":1,"note":"it\'s fine"}';
    assert.equal(formatResults([{ command: 'SELECT 1', rows: [[json]] }]), json);
    assert.deepEqual(JSON.parse(formatResults([{ command: 'SELECT 1', rows: [[json]] }])), {
      decision: 'begin', attempt_no: 1, note: "it's fine",
    });
  });

  test('an empty result prints an empty string, which the JSON helper treats as null', () => {
    assert.equal(formatResults([]), '');
    assert.equal(formatResults([{ command: 'SELECT 0', rows: [] }]), '');
  });

  test('a leading SELECT word is required, so a tag such as SELECTED does not count', () => {
    assert.equal(formatResults([{ command: 'SELECTED 1', rows: [['no']] }]), '');
  });
});

describe('ledgerErrorFrom (SQLSTATE mapping)', () => {
  test('a SQLSTATE is kept as the ledger code', () => {
    const error = ledgerErrorFrom({ code: '23514' });
    assert.ok(error instanceof LedgerDatabaseError);
    assert.equal(error.code, '23514');
  });

  test('an error without a SQLSTATE becomes database_error (connection failures, as before)', () => {
    assert.equal(ledgerErrorFrom({}).code, 'database_error');
    assert.equal(ledgerErrorFrom({ code: undefined }).code, 'database_error');
  });

  test('a malformed code is not trusted as a SQLSTATE', () => {
    assert.equal(ledgerErrorFrom({ code: 'not-a-state' }).code, 'database_error');
    assert.equal(ledgerErrorFrom({ code: '2351' }).code, 'database_error');
    assert.equal(ledgerErrorFrom({ code: 42 as unknown as string }).code, 'database_error');
  });

  test('the message names the code and never echoes SQL or the database detail', () => {
    const error = ledgerErrorFrom({ code: '23514' });
    assert.equal(error.message, 'Ledger database call failed (SQLSTATE 23514).');
    assert.ok(!/select|insert|password|host/i.test(error.message));
  });

  test('unavailableError carries database_unavailable', () => {
    assert.equal(unavailableError().code, 'database_unavailable');
  });
});
