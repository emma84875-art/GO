import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseCsv, CsvError } from '../src/csv.ts';

describe('parseCsv', () => {
  test('reads quoted fields with commas, doubled quotes and line breaks', () => {
    const rows = parseCsv('a,"b, c","say ""hi""","line\nbreak"\n1,2,3,4\n');
    assert.deepEqual(rows, [['a', 'b, c', 'say "hi"', 'line\nbreak'], ['1', '2', '3', '4']]);
  });

  test('keeps empty fields, accepts CRLF and strips a byte-order mark', () => {
    const rows = parseCsv('﻿id,name,,end\r\n7,,x,\r\n');
    assert.deepEqual(rows, [['id', 'name', '', 'end'], ['7', '', 'x', '']]);
  });

  test('refuses an unterminated quote instead of guessing', () => {
    assert.throws(() => parseCsv('a,"open\nb,c\n'), (error: unknown) => error instanceof CsvError);
  });

  test('refuses a quote inside an unquoted field', () => {
    assert.throws(() => parseCsv('a,b"c\n'), CsvError);
  });
});
