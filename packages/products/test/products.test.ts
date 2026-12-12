import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PRODUCT_TYPES, PRODUCT_MILESTONE, isProductType } from '../src/product-types.ts';
import { HOLD_TTL_MINUTES, holdExpiresAtUtc, checkHoldConversion } from '../src/holds.ts';
import { validateOfferSnapshot } from '../src/offer-snapshot.ts';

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
    assert.deepEqual(validateOfferSnapshot(validEnvelope), [{ code: 'product_rules_not_implemented', path: 'productType' }]);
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

  test('every product currently reports missing rules, so none can pass as usable before its milestone', () => {
    for (const productType of PRODUCT_TYPES) {
      assert.equal(validateOfferSnapshot({ ...validEnvelope, productType })[0]?.code, 'product_rules_not_implemented');
    }
  });
});
