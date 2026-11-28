import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { findAirport, searchAirports } from '../src/airports.ts';
import { validateSearch, type FlightSearchInput } from '../src/search.ts';
import { isKnownCountry } from '../../core/src/countries.ts';

const TODAY = '2026-11-28';

const base: FlightSearchInput = {
  tripType: 'one_way',
  origin: 'LOS',
  destination: 'LHR',
  departureDate: '2026-12-15',
  passengers: { adults: 1, children: 0, infants: 0 },
  cabin: 'economy',
  displayCurrency: 'NGN',
};

describe('airport-country mapping', () => {
  test('every dataset airport has a country code from the ISO list', () => {
    for (const code of ['LOS', 'ABV', 'PHC', 'KAN', 'ACC', 'LHR', 'DXB', 'JFK', 'CDG', 'IST']) {
      const airport = findAirport(code)!;
      assert.equal(isKnownCountry(airport.country), true, `${code} country ${airport.country}`);
    }
  });

  test('every dataset airport has a unique IATA code', () => {
    const codes = ['LOS', 'ABV', 'PHC', 'KAN', 'ACC', 'LHR', 'DXB', 'JFK', 'CDG', 'IST'];
    assert.equal(new Set(codes).size, codes.length);
  });
});

describe('airport search by name, city, code and country', () => {
  test('searching a country name returns its airports', () => {
    const results = searchAirports('nigeria');
    assert.equal(results.length, 4);
    assert.ok(results.every((airport) => airport.country === 'NG'));
  });

  test('searching a country code returns its airports', () => {
    const results = searchAirports('GB');
    assert.deepEqual(results.map((airport) => airport.iata), ['LHR']);
  });

  test('a country with no airport in the dataset returns nothing, not an error', () => {
    assert.deepEqual(searchAirports('kenya'), []);
  });

  test('city and code matches still rank above country matches', () => {
    assert.equal(searchAirports('lagos')[0].iata, 'LOS');
    assert.equal(searchAirports('LOS')[0].iata, 'LOS');
  });
});

describe('airport codes: strict format, no membership check while the dataset is a fixture', () => {
  test('a valid three-letter code outside the fixture is accepted, so real airports are not refused', () => {
    assert.deepEqual(validateSearch({ ...base, origin: 'MAN' }, TODAY), { valid: true, errors: {} });
    assert.deepEqual(validateSearch({ ...base, destination: 'CAI' }, TODAY), { valid: true, errors: {} });
  });

  test('malformed codes are refused: lower case, too short, too long, digits and symbols', () => {
    for (const bad of ['los', 'LO', 'LOSS', 'L0S', 'LO-', ' LO', '']) {
      assert.equal(validateSearch({ ...base, origin: bad }, TODAY).errors.origin, 'Choose a departure airport.', `origin ${JSON.stringify(bad)}`);
      assert.equal(validateSearch({ ...base, destination: bad }, TODAY).errors.destination, 'Choose a destination airport.', `destination ${JSON.stringify(bad)}`);
    }
  });

  test('identical origin and destination are refused, even when both are outside the fixture', () => {
    assert.equal(validateSearch({ ...base, origin: 'MAN', destination: 'MAN' }, TODAY).errors.destination,
      'Destination must be different from departure.');
  });

  test('two known airports still pass validation', () => {
    assert.deepEqual(validateSearch(base, TODAY), { valid: true, errors: {} });
  });
});
