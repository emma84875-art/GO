import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { countryCodesFor } from '../src/search-query.ts';

describe('countryCodesFor', () => {
  test('a three-letter airport code never matches a country name (FRA must not match France)', () => {
    assert.deepEqual(countryCodesFor('FRA'), []);
    assert.deepEqual(countryCodesFor('fra'), []);
  });

  test('a country name of four letters or more matches that country', () => {
    assert.ok(countryCodesFor('France').includes('FR'));
    assert.ok(countryCodesFor('nigeria').includes('NG'));
    assert.ok(countryCodesFor('kenya').includes('KE'));
  });

  test('a two-letter text matches only the exact country code, never a name', () => {
    assert.deepEqual(countryCodesFor('GB'), ['GB']);
    assert.deepEqual(countryCodesFor('gb'), ['GB']);
  });

  test('empty text matches nothing', () => {
    assert.deepEqual(countryCodesFor('   '), []);
  });
});
