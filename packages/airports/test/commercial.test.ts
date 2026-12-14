import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { classifyAirport } from '../src/commercial.ts';

describe('classifyAirport', () => {
  test('an IATA-coded large, medium or small airport with scheduled service is commercial', () => {
    for (const type of ['large_airport', 'medium_airport', 'small_airport']) {
      assert.equal(classifyAirport({ type, iata: 'ABC', scheduledService: true }), 'commercial');
    }
  });

  test('heliports, seaplane bases, balloonports and closed airports are never commercial, even with an IATA code', () => {
    for (const type of ['heliport', 'seaplane_base', 'balloonport', 'closed']) {
      assert.equal(classifyAirport({ type, iata: 'SPQ', scheduledService: true }), 'iata_excluded_type');
    }
  });

  test('an IATA-coded airport without scheduled service is kept but not offered', () => {
    assert.equal(classifyAirport({ type: 'large_airport', iata: 'DKR', scheduledService: false }), 'iata_not_scheduled');
  });

  test('an airport without an IATA code is never a commercial destination', () => {
    assert.equal(classifyAirport({ type: 'large_airport', iata: '', scheduledService: true }), 'no_iata');
  });
});
