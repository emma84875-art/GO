import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCarResults, filterCarResults, parseCarSearch, sortCarResults, type CarCatalogue, type CarSearchInput } from '../src/search.ts';
import { priceRental } from '../src/pricing.ts';
import { localDateTime, instantOf } from '../src/local-time.ts';
import { LOCATIONS, MODELS, POLICIES, FLEET, FIXTURE_PROVIDER_ID } from '../src/catalogue.ts';

const catalogue: CarCatalogue = {
  locations: LOCATIONS.map((l) => ({ ...l })),
  models: MODELS.map((m) => ({ ...m, prices: [{ currency: 'NGN', dailyRateMinor: m.dailyRateMinor.NGN, depositMinor: m.depositMinor.NGN, excessMinor: m.excessMinor.NGN }, { currency: 'GBP', dailyRateMinor: m.dailyRateMinor.GBP, depositMinor: m.depositMinor.GBP, excessMinor: m.excessMinor.GBP }] })),
  fleet: FLEET.map((u) => ({ locationId: u.locationId, modelId: u.modelId, units: u.units })),
  policies: POLICIES.map((p) => ({ ...p })),
};
const base: CarSearchInput = { location: 'lagos_airport', returnLocation: 'lagos_airport', pickupDate: '2027-03-01', pickupTime: '09:00', returnDate: '2027-03-04', returnTime: '09:00' };
const TODAY = '2027-01-10';
const policies = POLICIES.filter((p) => p.providerId === FIXTURE_PROVIDER_ID);
const availability = [
  { modelId: 'economy_manual', units: 2, free: 2 },
  { modelId: 'compact_automatic', units: 2, free: 1 },
  { modelId: 'suv_automatic', units: 1, free: 0 },
];

describe('car rental search input', () => {
  test('a valid search parses', () => {
    const parsed = parseCarSearch({ ...base }, TODAY, policies);
    assert.equal(parsed.ok, true);
  });

  test('a missing or malformed field is named', () => {
    const parsed = parseCarSearch({ ...base, pickupTime: '9am', location: 'Lagos!' }, TODAY, policies);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.ok(parsed.errors.pickupTime);
      assert.ok(parsed.errors.location);
    }
  });

  test('the return location defaults to the pickup location', () => {
    const parsed = parseCarSearch({ ...base, returnLocation: '' }, TODAY, policies);
    assert.equal(parsed.ok && parsed.input.returnLocation, 'lagos_airport');
  });

  test('dates are checked against every policy of the provider, so the strictest answer wins', () => {
    const strict = [...policies, { ...policies[0], vehicleClass: 'economy' as const, maxRentalDays: 2 }];
    const parsed = parseCarSearch({ ...base }, TODAY, strict);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.match(parsed.errors.returnDate, /at most 2 days/);
  });
});

describe('car rental results', () => {
  test('results cover the models stocked at the branch, with base prices and the free count', () => {
    const results = buildCarResults(base, catalogue, availability, policies);
    assert.deepEqual(results.map((r) => r.modelId).sort(), ['compact_automatic', 'economy_manual', 'suv_automatic']);
    const economy = results.find((r) => r.modelId === 'economy_manual');
    assert.equal(economy?.basePrice.totalMinor, 13_500_000);
    assert.equal(economy?.currency, 'NGN');
    assert.equal(economy?.deposit.amountMinor, 15_000_000);
  });

  test('a one-way search adds the pickup branch fee to the base price', () => {
    const oneWay = { ...base, returnLocation: 'lagos_island' };
    const results = buildCarResults(oneWay, catalogue, availability, policies);
    const economy = results.find((r) => r.modelId === 'economy_manual');
    assert.equal(economy?.basePrice.totalMinor, 13_500_000 + 5_000_000);
  });

  test('a one-way search across countries yields no results', () => {
    const crossing = { ...base, returnLocation: 'london_stpancras' };
    assert.equal(buildCarResults(crossing, catalogue, availability, policies).length, 0);
  });

  test('filters by category, transmission, seats, price and availability', () => {
    const results = buildCarResults(base, catalogue, availability, policies);
    assert.deepEqual(filterCarResults(results, { category: 'suv' }).map((r) => r.modelId), ['suv_automatic']);
    assert.deepEqual(filterCarResults(results, { transmission: 'manual' }).map((r) => r.modelId), ['economy_manual']);
    assert.equal(filterCarResults(results, { minSeats: 7 }).length, 0);
    assert.deepEqual(filterCarResults(results, { availableOnly: true }).map((r) => r.modelId).sort(), ['compact_automatic', 'economy_manual']);
    assert.ok(filterCarResults(results, { maxTotalMinor: 14_000_000 }).every((r) => r.basePrice.totalMinor <= 14_000_000));
  });

  test('sorts by price, by capacity and by category order', () => {
    const results = buildCarResults(base, catalogue, availability, policies);
    const prices = sortCarResults(results, 'price').map((r) => r.basePrice.totalMinor);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
    assert.equal(sortCarResults(results, 'category')[0].category, 'economy');
    assert.equal(sortCarResults(results, 'capacity')[0].seats >= sortCarResults(results, 'capacity').at(-1)!.seats, true);
  });
});

describe('car rental pricing', () => {
  test('a young driver fee and full cover are added per day, one-way once', () => {
    const price = priceRental({ currency: 'GBP', dailyRateMinor: 3500, fullCoverPerDayMinor: 1200, youngDriverPerDayMinor: 900, oneWayFeeMinor: 4000, hours: 50, includeFullCover: true, youngDriverCount: 2, oneWay: true });
    assert.equal(price.billableDays, 3);
    assert.deepEqual(price.lines.map((l) => l.amountMinor), [10500, 3600, 2700, 4000]);
    assert.equal(price.totalMinor, 20800);
  });

  test('no optional line appears when none applies', () => {
    const price = priceRental({ currency: 'NGN', dailyRateMinor: 100, fullCoverPerDayMinor: 5, youngDriverPerDayMinor: 5, oneWayFeeMinor: 9, hours: 1, includeFullCover: false, youngDriverCount: 0, oneWay: false });
    assert.equal(price.lines.length, 1);
    assert.equal(price.totalMinor, 100);
  });
});

describe('branch local time', () => {
  test('an instant reads back as the branch wall-clock time', () => {
    assert.deepEqual(localDateTime('2027-03-01T08:00:00Z', 'Africa/Lagos'), { date: '2027-03-01', time: '09:00' });
    assert.deepEqual(localDateTime('2027-07-01T08:00:00Z', 'Europe/London'), { date: '2027-07-01', time: '09:00' });
  });

  test('a local time converts to the correct instant, including summer time in London', () => {
    assert.equal(instantOf('2027-03-01', '09:00', 'Africa/Lagos'), '2027-03-01T08:00:00.000Z');
    assert.equal(instantOf('2027-07-01', '09:00', 'Europe/London'), '2027-07-01T08:00:00.000Z');
    assert.equal(instantOf('2027-01-15', '09:00', 'Europe/London'), '2027-01-15T09:00:00.000Z');
  });

  test('an unknown time zone is not guessed', () => {
    assert.equal(localDateTime('2027-03-01T08:00:00Z', 'Mars/Olympus'), null);
  });
});
