import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PRODUCT_TYPES, PRODUCT_MILESTONE, isProductType } from '../src/product-types.ts';
import { HOLD_TTL_MINUTES, holdExpiresAtUtc, checkHoldConversion } from '../src/holds.ts';
import { validateOfferSnapshot } from '../src/offer-snapshot.ts';
import { flightProductIssues } from '../src/flight-rules.ts';
import { hotelProductIssues } from '../src/hotel-rules.ts';

const validEnvelope = {
  productType: 'hotel',
  currency: 'NGN',
  amountMinor: 150000,
  validUntilUtc: '2099-01-01T00:00:00.000Z',
  isFixture: true,
  product: { roomCode: 'DEV-ROOM-1' },
};

describe('product types', () => {
  test('exactly the five GO products, each mapped to a milestone', () => {
    assert.deepEqual([...PRODUCT_TYPES], ['flight', 'hotel', 'car_rental', 'holiday_package', 'cruise']);
    assert.equal(PRODUCT_MILESTONE.car_rental, 'car_rentals');
    assert.equal(PRODUCT_MILESTONE.cruise, 'cruises');
  });

  test('isProductType accepts only known products', () => {
    assert.equal(isProductType('flight'), true);
    assert.equal(isProductType('ferry'), false);
    assert.equal(isProductType(undefined), false);
  });
});

describe('application holds', () => {
  test('TTL is 15 minutes and expiry is computed from creation time', () => {
    assert.equal(HOLD_TTL_MINUTES, 15);
    assert.equal(holdExpiresAtUtc('2026-12-12T10:00:00.000Z'), '2026-12-12T10:15:00.000Z');
  });

  test('an active hold before its expiry can be converted', () => {
    const result = checkHoldConversion(
      { status: 'active', expiresAtUtc: '2026-12-12T10:15:00.000Z' },
      '2026-12-12T10:14:59.000Z',
    );
    assert.deepEqual(result, { ok: true });
  });

  test('an active hold at or after its expiry is refused even before the worker marks it', () => {
    const atExpiry = checkHoldConversion({ status: 'active', expiresAtUtc: '2026-12-12T10:15:00.000Z' }, '2026-12-12T10:15:00.000Z');
    const after = checkHoldConversion({ status: 'active', expiresAtUtc: '2026-12-12T10:15:00.000Z' }, '2026-12-12T10:20:00.000Z');
    assert.deepEqual(atExpiry, { ok: false, reason: 'expired' });
    assert.deepEqual(after, { ok: false, reason: 'expired' });
  });

  test('closed holds are refused whatever their expiry', () => {
    for (const status of ['expired', 'released', 'converted'] as const) {
      assert.deepEqual(
        checkHoldConversion({ status, expiresAtUtc: '2099-01-01T00:00:00.000Z' }, '2026-12-12T10:00:00.000Z'),
        { ok: false, reason: 'closed' },
      );
    }
  });

  test('invalid timestamps are rejected rather than treated as valid', () => {
    assert.throws(() => holdExpiresAtUtc('not-a-date'), RangeError);
    assert.throws(
      () => checkHoldConversion({ status: 'active', expiresAtUtc: 'nope' }, '2026-12-12T10:00:00.000Z'),
      RangeError,
    );
  });
});

describe('offer snapshot envelope', () => {
  test('a well-formed envelope passes the shared checks and reports only the missing product rules', () => {
    // Car rentals now have their own rules (car-rental-rules.test.ts). Holiday packages have none yet.
    assert.deepEqual(validateOfferSnapshot({ ...validEnvelope, productType: 'holiday_package' }), [{ code: 'product_rules_not_implemented', path: 'productType' }]);
  });

  test('unknown product types, bad currency, bad amounts and bad expiry are each reported', () => {
    const codes = validateOfferSnapshot({
      ...validEnvelope,
      productType: 'ferry',
      currency: 'naira',
      amountMinor: -1,
      validUntilUtc: 'soon',
    }).map((issue) => issue.code);
    assert.deepEqual(codes.sort(), ['invalid_amount', 'invalid_currency', 'invalid_expiry', 'unknown_product_type'].sort());
  });

  test('amounts must be safe non-negative integers, not floats', () => {
    assert.equal(validateOfferSnapshot({ ...validEnvelope, amountMinor: 10.5 })[0]?.code, 'invalid_amount');
    assert.equal(validateOfferSnapshot({ ...validEnvelope, amountMinor: Number.MAX_SAFE_INTEGER + 1 })[0]?.code, 'invalid_amount');
  });

  test('the fixture flag is mandatory, so a snapshot cannot silently pose as real inventory', () => {
    const { isFixture: _omitted, ...withoutFlag } = validEnvelope;
    assert.equal(validateOfferSnapshot(withoutFlag)[0]?.code, 'fixture_flag_required');
  });

  test('supplier, booking, ticket, capture and confirmation claims are refused at any depth', () => {
    const issues = validateOfferSnapshot({
      ...validEnvelope,
      supplierOrderId: 'SUP-1',
      product: { roomCode: 'X', nested: { PNR: 'ABC123', ticketNumbers: ['0011'] }, confirmed: true },
    });
    const forbidden = issues.filter((issue) => issue.code === 'forbidden_field').map((issue) => issue.path).sort();
    assert.deepEqual(forbidden, ['product.confirmed', 'product.nested.PNR', 'product.nested.ticketNumbers', 'supplierOrderId'].sort());
  });

  test('non-object input and non-object product bodies are invalid shapes', () => {
    assert.deepEqual(validateOfferSnapshot(null), [{ code: 'invalid_shape', path: '' }]);
    assert.equal(validateOfferSnapshot({ ...validEnvelope, product: [] })[0]?.code, 'invalid_shape');
  });

  test('products without rules yet report missing rules, so none can pass as usable before its milestone', () => {
    for (const productType of PRODUCT_TYPES.filter((p) => p !== 'flight' && p !== 'hotel' && p !== 'car_rental')) {
      assert.equal(validateOfferSnapshot({ ...validEnvelope, productType })[0]?.code, 'product_rules_not_implemented');
    }
  });

  test('a non-fixture offer is refused for every product while live inventory is not enabled', () => {
    for (const productType of PRODUCT_TYPES) {
      const issues = validateOfferSnapshot({ ...validEnvelope, productType, isFixture: false });
      assert.equal(issues[0]?.code, 'live_inventory_not_enabled');
    }
  });
});

const flightBody = {
  offerId: 'fixture_LOS_LHR_economy_2_ow',
  tripType: 'one_way',
  cabin: 'economy',
  journeys: [[{
    origin: 'LOS', destination: 'LHR', departureUtc: '2099-01-01T08:00:00Z', arrivalUtc: '2099-01-01T15:05:00Z',
    departureTimeZone: 'Africa/Lagos', arrivalTimeZone: 'Europe/London', carrier: 'MK', flightNumber: '110',
  }]],
};
const flightEnvelope = { productType: 'flight', currency: 'USD', amountMinor: 68000, validUntilUtc: '2099-01-01T00:00:00Z', isFixture: true, product: flightBody };

describe('flight product rules', () => {
  test('a complete one-way flight offer is accepted by the shared and flight rules', () => {
    assert.deepEqual(validateOfferSnapshot(flightEnvelope), []);
  });

  test('a round trip needs two journeys and a multi-city trip needs at least two', () => {
    const roundTrip = { ...flightBody, tripType: 'round_trip' };
    assert.ok(flightProductIssues(roundTrip).some((i) => i.path === 'product.journeys'));
    assert.deepEqual(flightProductIssues({ ...roundTrip, journeys: [flightBody.journeys[0], flightBody.journeys[0]] }), []);
    assert.ok(flightProductIssues({ ...flightBody, tripType: 'multi_city' }).some((i) => i.path === 'product.journeys'));
  });

  test('arrival must be after departure, and airports and carriers must be well formed', () => {
    const seg = flightBody.journeys[0][0];
    const bad = { ...flightBody, journeys: [[{ ...seg, arrivalUtc: '2098-12-31T08:00:00Z', origin: 'lagos', carrier: 'MKK' }]] };
    const paths = flightProductIssues(bad).map((i) => i.path).sort();
    assert.deepEqual(paths, ['product.journeys[0][0].arrivalUtc', 'product.journeys[0][0].carrier', 'product.journeys[0][0].origin'].sort());
  });

  test('an offer id, cabin or trip type outside the allowed values is refused', () => {
    const paths = flightProductIssues({ ...flightBody, offerId: '', cabin: 'couch', tripType: 'cruise' }).map((i) => i.path).sort();
    assert.deepEqual(paths, ['product.cabin', 'product.offerId', 'product.tripType'].sort());
  });

  test('supplier fields inside a flight body are refused by the shared envelope', () => {
    const issues = validateOfferSnapshot({ ...flightEnvelope, product: { ...flightBody, pnr: 'ABC123' } });
    assert.ok(issues.some((i) => i.code === 'forbidden_field' && i.path === 'product.pnr'));
  });
});

// Hotel rules: a complete fixture hotel offer is accepted; each defect is reported at its own path.
const hotelBody = {
  offerId: 'fixture_fixture_lagos_marina_standard_double_2027-02-01_2027-02-03_a2_c8',
  propertyId: 'fixture_lagos_marina',
  roomTypeId: 'standard_double',
  checkIn: '2027-02-01',
  checkOut: '2027-02-03',
  nights: 2,
  rooms: 1,
  adults: 2,
  childAges: [8],
  lines: [
    { label: 'Standard double, 2 nights', amountMinor: 17_000_000 },
    { label: 'Children, 1 × 2 nights', amountMinor: 3_000_000 },
  ],
  totalMinor: 20_000_000,
};
const hotelEnvelope = { productType: 'hotel', currency: 'NGN', amountMinor: 20_000_000, validUntilUtc: '2099-01-01T00:00:00Z', isFixture: true, product: hotelBody };

describe('hotel product rules', () => {
  test('a complete fixture hotel offer is accepted by the shared and hotel rules', () => {
    assert.deepEqual(validateOfferSnapshot(hotelEnvelope), []);
  });

  test('the stay must have a valid date order and a matching night count', () => {
    assert.ok(hotelProductIssues({ ...hotelBody, checkOut: '2027-02-01' }).some((i) => i.path === 'product.checkIn'));
    assert.ok(hotelProductIssues({ ...hotelBody, nights: 3 }).some((i) => i.path === 'product.nights'));
    assert.ok(hotelProductIssues({ ...hotelBody, rooms: 0 }).some((i) => i.path === 'product.rooms'));
    assert.ok(hotelProductIssues({ ...hotelBody, rooms: 5 }).some((i) => i.path === 'product.rooms'));
  });

  test('the price lines must be whole minor-unit amounts that add up to the total', () => {
    assert.ok(hotelProductIssues({ ...hotelBody, lines: [{ label: 'Room', amountMinor: 1.5 }] }).some((i) => i.path === 'product.lines.0.amountMinor'));
    assert.ok(hotelProductIssues({ ...hotelBody, totalMinor: 19_000_000 }).some((i) => i.path === 'product.totalMinor'));
  });

  test('child ages must be whole numbers from 0 to 17', () => {
    assert.ok(hotelProductIssues({ ...hotelBody, childAges: [18] }).some((i) => i.path === 'product.childAges'));
  });
});
