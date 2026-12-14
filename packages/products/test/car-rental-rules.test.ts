import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { carRentalProductIssues } from '../src/car-rental-rules.ts';
import { validateOfferSnapshot } from '../src/offer-snapshot.ts';

const product = {
  offerId: 'economy_manual:lagos_airport:2027-03-01',
  locationId: 'lagos_airport',
  returnLocationId: 'lagos_airport',
  modelId: 'economy_manual',
  vehicleClass: 'economy',
  pickupAtUtc: '2027-03-01T08:00:00.000Z',
  returnAtUtc: '2027-03-04T08:00:00.000Z',
  billableDays: 3,
  includeFullCover: true,
  oneWay: false,
  youngDriverCount: 0,
  lines: [{ code: 'daily_rate', label: '3 days at the daily rate', amountMinor: 13_500_000 }, { code: 'full_cover', label: 'Full cover insurance', amountMinor: 4_500_000 }],
  totalMinor: 18_000_000,
};

describe('car rental offer snapshot rules', () => {
  test('a valid car rental offer has no issues', () => {
    assert.deepEqual(carRentalProductIssues(product), []);
  });

  test('the lines must add up to the total', () => {
    assert.ok(carRentalProductIssues({ ...product, totalMinor: 1 }).some((i) => i.path === 'product.totalMinor'));
  });

  test('a return before the pickup is refused', () => {
    assert.ok(carRentalProductIssues({ ...product, returnAtUtc: '2027-02-28T08:00:00.000Z' }).length > 0);
  });

  test('one-way must agree with the branches', () => {
    assert.ok(carRentalProductIssues({ ...product, oneWay: true }).some((i) => i.path === 'product.oneWay'));
  });

  test('driver personal data is refused anywhere in the offer', () => {
    const leaks = [
      { ...product, firstName: 'Ngozi' },
      { ...product, lines: [{ ...product.lines[0], label: 'x' }], drivers: [{ firstName: 'Ngozi' }] },
      { ...product, meta: { licenceNumber: 'NGLIC998877' } },
      { ...product, meta: { passportNumber: 'A1234567' } },
      { ...product, meta: { driverSealed: 'x' } },
    ];
    for (const leak of leaks) {
      const issues = carRentalProductIssues(leak);
      assert.ok(issues.some((i) => i.code === 'driver_data_not_allowed'), `expected a refusal for ${JSON.stringify(leak).slice(0, 80)}`);
    }
  });

  test('a count of young drivers is not personal data', () => {
    assert.deepEqual(carRentalProductIssues({ ...product, youngDriverCount: 1, lines: [...product.lines, { code: 'young_driver', label: 'Young driver fee', amountMinor: 3_000_000 }], totalMinor: 21_000_000 }), []);
  });

  test('the envelope accepts a car rental offer through the registered rules', () => {
    const issues = validateOfferSnapshot({
      productType: 'car_rental',
      currency: 'NGN',
      amountMinor: 18_000_000,
      validUntilUtc: '2027-03-01T00:00:00.000Z',
      isFixture: true,
      product,
    });
    assert.deepEqual(issues, []);
  });
});
