import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addIsoDays,
  fixtureOffer,
  FIXTURE_PROPERTIES,
  inventoryPeriodsOverlap,
  isOccupancyAllowed,
  isValidOccupancyRule,
  nightsBetween,
  priceStay,
  remainingRooms,
  type RoomType,
} from '../src/index.ts';

const DOUBLE: RoomType = {
  id: 'double', name: 'Double', nightlyRateMinor: 8_500_000, childNightlyRateMinor: 1_500_000,
  occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 },
};

describe('stay dates', () => {
  test('nights are counted from check-in to check-out, across month and year ends', () => {
    assert.equal(nightsBetween('2027-02-27', '2027-03-02'), 3);
    assert.equal(nightsBetween('2026-12-30', '2027-01-02'), 3);
    assert.equal(addIsoDays('2027-02-28', 1), '2027-03-01');
  });

  test('a stay must have at least one night and at most 28', () => {
    assert.equal(nightsBetween('2027-02-01', '2027-02-01'), null);
    assert.equal(nightsBetween('2027-02-02', '2027-02-01'), null);
    assert.equal(nightsBetween('2027-02-01', '2027-03-01'), 28);
    assert.equal(nightsBetween('2027-02-01', '2027-03-02'), null);
  });

  test('impossible or malformed dates are refused, not rolled over', () => {
    assert.equal(nightsBetween('2027-02-30', '2027-03-02'), null);
    assert.equal(nightsBetween('2027-2-1', '2027-02-03'), null);
    assert.equal(addIsoDays('2027-02-31', 1), null);
  });
});

describe('occupancy', () => {
  test('a room rule must be internally consistent', () => {
    assert.equal(isValidOccupancyRule(DOUBLE.occupancy), true);
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, minAdults: 0 }), false);
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, maxOccupancy: 1 }), false, 'occupancy below max adults');
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, maxOccupancy: 4 }), false, 'occupancy above adults plus children');
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, childMaxAge: undefined }), false, 'children allowed needs a child maximum age');
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, maxChildren: 0, maxOccupancy: 2, childMaxAge: undefined }), true);
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, maxChildren: 0, childMaxAge: 11 }), false, 'child age with no children allowed');
    assert.equal(isValidOccupancyRule({ ...DOUBLE.occupancy, childMaxAge: 18 }), false);
  });

  test('travellers must fit the room, and a child must be at or below the room child maximum age', () => {
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 2, [8]), true);
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 2, [8, 9]), false, 'more children than the room allows');
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 2, [12]), false, 'a 12-year-old is not a child in this room');
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 3, []), false, 'more adults than the room allows');
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 1.5, []), false, 'a fractional adult count is refused');
    assert.equal(isOccupancyAllowed(DOUBLE.occupancy, 1, [-1]), false);
  });
});

describe('inventory', () => {
  test('periods for one room type may not overlap; periods for different room types may', () => {
    const period = (roomTypeId: string, startDate: string, endDate: string) => ({ roomTypeId, startDate, endDate, capacity: 4, reserved: 0 });
    assert.equal(inventoryPeriodsOverlap([period('a', '2027-01-01', '2027-01-10'), period('a', '2027-01-10', '2027-01-20')]), true, 'shared end date overlaps');
    assert.equal(inventoryPeriodsOverlap([period('a', '2027-01-01', '2027-01-09'), period('a', '2027-01-10', '2027-01-20')]), false);
    assert.equal(inventoryPeriodsOverlap([period('a', '2027-01-01', '2027-01-10'), period('b', '2027-01-05', '2027-01-06')]), false);
  });

  test('remaining rooms never go below zero', () => {
    assert.equal(remainingRooms({ capacity: 5, reserved: 2 }), 3);
    assert.equal(remainingRooms({ capacity: 2, reserved: 5 }), 0);
  });
});

describe('stay pricing in integer minor units', () => {
  test('room nights and child supplements add up to the total, with each line shown', () => {
    const result = priceStay({ room: DOUBLE, currency: 'NGN', checkIn: '2027-02-01', checkOut: '2027-02-04', adults: 2, childAges: [8] });
    assert.ok(result.ok);
    assert.equal(result.nights, 3);
    assert.deepEqual(result.lines.map((line) => line.amountMinor), [25_500_000, 4_500_000]);
    assert.equal(result.totalMinor, 30_000_000);
    assert.equal(result.lines.reduce((sum, line) => sum + line.amountMinor, 0), result.totalMinor);
  });

  test('no floating-point rounding: a rate that is not exact in binary still gives an exact integer total', () => {
    const room: RoomType = { ...DOUBLE, nightlyRateMinor: 1_000_001, childNightlyRateMinor: 0, occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 } };
    const result = priceStay({ room, currency: 'GBP', checkIn: '2027-02-01', checkOut: '2027-02-08', adults: 1, childAges: [] });
    assert.ok(result.ok);
    assert.equal(result.totalMinor, 7_000_007);
    assert.ok(Number.isSafeInteger(result.totalMinor));
  });

  test('refusals are explicit: bad dates, occupancy, currency and rates', () => {
    const base = { room: DOUBLE, currency: 'NGN', checkIn: '2027-02-01', checkOut: '2027-02-03', adults: 2, childAges: [] };
    assert.deepEqual(priceStay({ ...base, checkOut: '2027-02-01' }), { ok: false, reason: 'dates' });
    assert.deepEqual(priceStay({ ...base, adults: 3 }), { ok: false, reason: 'occupancy' });
    assert.deepEqual(priceStay({ ...base, currency: 'XXX' }), { ok: false, reason: 'currency' });
    assert.deepEqual(priceStay({ ...base, room: { ...DOUBLE, nightlyRateMinor: -1 } }), { ok: false, reason: 'rate' });
    assert.deepEqual(priceStay({ ...base, room: { ...DOUBLE, nightlyRateMinor: 1.5 } }), { ok: false, reason: 'rate' });
    assert.deepEqual(priceStay({ ...base, room: { ...DOUBLE, nightlyRateMinor: Number.MAX_SAFE_INTEGER } }), { ok: false, reason: 'rate' });
  });
});

describe('fixture catalogue', () => {
  test('every property is marked as fixture data, and every offer is a fixture offer with its own identity', () => {
    assert.ok(FIXTURE_PROPERTIES.length >= 2);
    for (const property of FIXTURE_PROPERTIES) assert.equal(property.isFixture, true);
    const offer = fixtureOffer('fixture_lagos_marina', 'standard_double', { checkIn: '2027-02-01', checkOut: '2027-02-03', adults: 2, childAges: [5] });
    assert.ok(offer);
    assert.equal(offer.isFixture, true);
    assert.equal(offer.source, 'fixture');
    assert.equal(offer.currency, 'NGN');
    assert.equal(offer.totalMinor, 17_000_000 + 3_000_000);
    const other = fixtureOffer('fixture_lagos_marina', 'standard_double', { checkIn: '2027-02-01', checkOut: '2027-02-03', adults: 2, childAges: [] });
    assert.notEqual(offer.id, other?.id, 'different occupancy gives a different offer id');
  });

  test('an unknown property, room or impossible occupancy gives no offer', () => {
    const stay = { checkIn: '2027-02-01', checkOut: '2027-02-03', adults: 2, childAges: [] };
    assert.equal(fixtureOffer('nope', 'standard_double', stay), null);
    assert.equal(fixtureOffer('fixture_lagos_marina', 'nope', stay), null);
    assert.equal(fixtureOffer('fixture_lagos_marina', 'standard_double', { ...stay, adults: 5 }), null);
  });
});
