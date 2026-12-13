// Money rule for hotel results: amounts are compared only within one currency, and a price limit needs the currency it
// is in. No conversion exists in GO's hotel code, so none is assumed.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { currenciesIn, filterHotelResults, minorPerMajor, sortHotelResults, type PropertyResult } from '../src/index.ts';

function property(id: string, currency: string, fromTotalMinor: number | null): PropertyResult {
  return {
    propertyId: id,
    name: id,
    city: 'City',
    countryCode: 'XX',
    starRating: 3,
    description: '',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    amenities: [],
    cancellation: '',
    currency,
    fromTotalMinor,
    rooms: [],
    isFixture: true,
  };
}

const MIXED = [
  property('ngn_cheap', 'NGN', 1_000_000),
  property('gbp_cheap', 'GBP', 20_000),
  property('gbp_dear', 'GBP', 90_000),
  property('ngn_none', 'NGN', null),
];

describe('price limits are compared only within one currency', () => {
  it('a price limit without a currency is refused rather than compared across currencies', () => {
    assert.throws(() => filterHotelResults(MIXED, { maxTotalMinor: 50_000 }), RangeError);
  });

  it('a GBP limit keeps GBP hotels under the limit and drops every NGN hotel', () => {
    const out = filterHotelResults(MIXED, { currency: 'GBP', maxTotalMinor: 50_000 });
    assert.deepEqual(out.map((r) => r.propertyId), ['gbp_cheap']);
  });

  it('an NGN amount is never kept against a GBP limit, even when the number is smaller', () => {
    const out = filterHotelResults([property('ngn_small', 'NGN', 100)], { currency: 'GBP', maxTotalMinor: 50_000 });
    assert.equal(out.length, 0);
  });

  it('the currencies in a result set are listed once, in code order', () => {
    assert.deepEqual(currenciesIn(MIXED), ['GBP', 'NGN']);
  });

  it('a price sort groups by currency code before the price, so currencies never interleave', () => {
    const sorted = sortHotelResults(MIXED, 'price').map((r) => r.propertyId);
    assert.deepEqual(sorted, ['gbp_cheap', 'gbp_dear', 'ngn_cheap', 'ngn_none']);
  });

  it('only currencies with a known minor-unit scale can carry a whole-amount price limit', () => {
    assert.equal(minorPerMajor('NGN'), 100);
    assert.equal(minorPerMajor('GBP'), 100);
    assert.equal(minorPerMajor('JPY'), null);
    assert.equal(minorPerMajor('xyz'), null);
  });
});
