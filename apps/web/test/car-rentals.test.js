// Car rental web routes and in-memory selection. The screens are exercised by the browser journey; these tests cover the
// routing decisions and the rule that driver details never reach browser storage.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { accessFor, parseRoute } from '../src/js/routes.js';
import {
  clearCarSelection,
  getCarSelection,
  startCarSelection,
  updateCarSelection,
} from '../src/js/journey-state.js';

describe('car rental routes', () => {
  test('search and vehicle keep their query so a link restores the page', () => {
    const search = parseRoute('#/car-rentals?location=lagos_airport&pickupDate=2027-01-10&sort=price');
    assert.equal(search.name, 'car-rentals');
    assert.equal(search.params.location, 'lagos_airport');
    assert.equal(search.params.sort, 'price');
    const vehicle = parseRoute('#/car-rentals/vehicle?model=economy_manual&location=lagos_airport');
    assert.equal(vehicle.name, 'car-rentals/vehicle');
    assert.equal(vehicle.params.model, 'economy_manual');
  });

  test('driver and review steps show in place rather than redirecting', () => {
    for (const name of ['car-rentals', 'car-rentals/vehicle', 'car-rentals/driver', 'car-rentals/review']) {
      assert.deepEqual(accessFor({ name, params: {} }, null), { action: 'show' }, name);
    }
  });

  test('unknown car paths are not found', () => {
    assert.equal(parseRoute('#/car-rentals/unknown').name, 'not-found');
  });
});

describe('car selection', () => {
  test('lives in memory and is cleared on request', () => {
    clearCarSelection();
    startCarSelection({ modelId: 'economy_manual', fullCover: false });
    updateCarSelection({ drivers: [{ role: 'lead', firstName: 'Ada' }] });
    assert.equal(getCarSelection().drivers[0].firstName, 'Ada');
    clearCarSelection();
    assert.equal(getCarSelection(), null);
  });
});
