// Hotel web logic and routes. The hotel screens read the same rules the API enforces: stay checks, the URL shape,
// filters and sorts, and the access decision. These tests run without a browser; the browser journey covers the screens.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { accessFor, parseRoute } from '../src/js/routes.js';
import {
  applyFilters,
  checkSearch,
  priceLimitCurrency,
  checkStay,
  filtersFromParams,
  hotelHash,
  paramsFromFilters,
  paramsFromStay,
  stayFromParams,
} from '../src/js/hotel-logic.js';

const TODAY = '2026-12-13';
const SEARCH = { destinationId: 'lagos', checkIn: '2026-12-20', checkOut: '2026-12-22', rooms: 1, adults: 2, childAges: [] };

describe('hotel routes', () => {
  test('hotel pages parse their parameters from the URL', () => {
    assert.deepEqual(parseRoute('#/hotels?destinationId=lagos&checkIn=2026-12-20'), {
      name: 'hotels',
      params: { destinationId: 'lagos', checkIn: '2026-12-20' },
    });
    assert.equal(parseRoute('#/hotels/property?id=fixture_lagos_marina').name, 'hotels/property');
    assert.equal(parseRoute('#/hotels/guest').name, 'hotels/guest');
    assert.equal(parseRoute('#/hotels/review').name, 'hotels/review');
  });

  test('hotel pages are shown without a session, as the flight steps are', () => {
    for (const name of ['hotels', 'hotels/property', 'hotels/guest', 'hotels/review']) {
      assert.deepEqual(accessFor({ name, params: {} }, null), { action: 'show' }, name);
    }
  });

  test('an unknown hotel path is not found', () => {
    assert.equal(parseRoute('#/hotels/admin').name, 'not-found');
  });
});

describe('hotel stay and URL', () => {
  test('a stay round-trips through the URL', () => {
    const stay = stayFromParams(paramsFromStay({ ...SEARCH, childAges: [4, 9] }));
    assert.equal(stay.checkIn, '2026-12-20');
    assert.equal(stay.rooms, 1);
    assert.equal(stay.adults, 2);
    assert.deepEqual(stay.childAges, [4, 9]);
  });

  test('a malformed guest count stays invalid rather than defaulting', () => {
    const stay = stayFromParams({ rooms: 'many' });
    assert.ok(Number.isNaN(stay.rooms));
  });

  test('the search needs a destination in a valid shape and dates in order', () => {
    const bad = checkSearch({ ...SEARCH, destinationId: 'Not A Place!', checkOut: '2026-12-19' }, TODAY);
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.destinationId);
    assert.ok(bad.errors.checkOut);
    assert.equal(checkSearch(SEARCH, TODAY).ok, true);
  });

  test('a stay cannot start in the past', () => {
    const result = checkStay({ ...SEARCH, checkIn: '2026-12-01', checkOut: '2026-12-03' }, TODAY);
    assert.equal(result.ok, false);
    assert.match(result.errors.checkIn, /past/);
  });

  test('a child age outside 0 to 17 is refused', () => {
    const result = checkStay({ ...SEARCH, childAges: [18] }, TODAY);
    assert.equal(result.ok, false);
    assert.ok(result.errors.childAges);
  });

  test('a hotel link carries its parameters and no undefined values', () => {
    assert.equal(hotelHash('hotels/property', { id: 'fixture_london_river', adults: 2, childAges: '' }),
      '#/hotels/property?id=fixture_london_river&adults=2');
  });
});

describe('hotel filters and sorts', () => {
  const results = [
    { propertyId: 'a', name: 'Alpha', starRating: 3, fromTotalMinor: 17000000, currency: 'NGN', amenities: ['Pool'], rooms: [{ available: true }] },
    { propertyId: 'b', name: 'Beta', starRating: 5, fromTotalMinor: null, currency: 'NGN', amenities: ['Pool', 'Gym'], rooms: [{ available: false }] },
    { propertyId: 'c', name: 'Gamma', starRating: 4, fromTotalMinor: 14000, currency: 'GBP', amenities: ['Gym'], rooms: [{ available: true }] },
  ];

  test('filters and sorts read from the URL default to the lowest price', () => {
    const filters = filtersFromParams({});
    assert.equal(filters.sort, 'price');
    assert.deepEqual(filters.amenities, []);
    assert.equal(filters.maxMajor, null);
    assert.equal(filters.availableOnly, false);
  });

  test('filters round-trip through the URL', () => {
    const filters = { sort: 'stars', amenities: ['Pool', 'Gym'], maxMajor: 500, availableOnly: true };
    assert.deepEqual(filtersFromParams(paramsFromFilters(filters)), filters);
  });

  test('an amenity filter keeps only hotels offering every amenity', () => {
    const out = applyFilters(results, { sort: 'name', amenities: ['Pool', 'Gym'], maxMajor: null, availableOnly: false });
    assert.deepEqual(out.map((item) => item.propertyId), ['b']);
  });

  test('an available-only filter drops sold-out hotels', () => {
    const out = applyFilters(results, { sort: 'name', amenities: [], maxMajor: null, availableOnly: true });
    assert.deepEqual(out.map((item) => item.propertyId), ['a', 'c']);
  });

  test('a price cap in major units compares in minor units, within one currency', () => {
    const ngn = results.filter((item) => item.currency === 'NGN');
    const out = applyFilters(ngn, { sort: 'price', amenities: [], maxMajor: 200000, availableOnly: false });
    assert.deepEqual(out.map((item) => item.propertyId), ['a']);
  });

  test('a price cap is not applied across mixed currencies', () => {
    const out = applyFilters(results, { sort: 'price', amenities: [], maxMajor: 200000, availableOnly: false });
    assert.deepEqual(out.map((item) => item.propertyId), ['c', 'a', 'b'], 'all results kept, grouped by currency code');
  });

  test('the price limit currency is the one shared currency, or none when currencies mix', () => {
    assert.equal(priceLimitCurrency(results), null);
    assert.equal(priceLimitCurrency(results.filter((item) => item.currency === 'NGN')), 'NGN');
  });

  test('the price sort puts hotels with no bookable room last', () => {
    const out = applyFilters(results, { sort: 'price', amenities: [], maxMajor: null, availableOnly: false });
    assert.equal(out.at(-1).propertyId, 'b');
  });

  test('the star sort is highest first', () => {
    const out = applyFilters(results, { sort: 'stars', amenities: [], maxMajor: null, availableOnly: false });
    assert.deepEqual(out.map((item) => item.starRating), [5, 4, 3]);
  });
});
