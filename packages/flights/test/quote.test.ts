import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { checkPassengers, quoteBreakdown, mixTotal } from '../src/quote.ts';
import type { Offer } from '../src/supplier.ts';

const TODAY = '2026-12-12';
const TRAVEL = '2027-02-01';
const adultMix = { adults: 2, children: 0, infants: 0 };

const adult = (firstName: string, dateOfBirth = '1990-05-04') => ({ type: 'adult', firstName, lastName: 'Okafor', dateOfBirth });

describe('passenger checks', () => {
  test('two adults matching the mix are accepted and trimmed', () => {
    const result = checkPassengers([adult(' Ada '), adult('Chidi')], adultMix, TRAVEL, TODAY);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.passengers[0].firstName, 'Ada');
  });

  test('the number of travellers must equal the search mix', () => {
    const result = checkPassengers([adult('Ada')], adultMix, TRAVEL, TODAY);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.errors.passengers.includes('2 travellers'));
  });

  test('a traveller whose age does not match their declared type is refused on the travel date', () => {
    // Born 2020-01-01, so on 2027-02-01 this traveller is 7: a child, not an adult.
    const result = checkPassengers([adult('Ada'), adult('Tunde', '2020-01-01')], adultMix, TRAVEL, TODAY);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.errors['passengers.1.dateOfBirth']);
  });

  test('the age is read on the travel date, not today', () => {
    // Born 2014-12-20. Today (2026-12-12) they are 11, but on the travel date (2027-02-01) they are 12, so the adult
    // type is correct. Reading the age today would wrongly refuse this traveller.
    const mix = { adults: 1, children: 0, infants: 0 };
    const onTravelDate = checkPassengers([{ type: 'adult', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '2014-12-20' }], mix, TRAVEL, TODAY);
    assert.equal(onTravelDate.ok, true);
  });

  test('invalid names, impossible dates and future dates are reported per field', () => {
    const result = checkPassengers(
      [
        { type: 'adult', firstName: 'A', lastName: 'Ok<script>', dateOfBirth: '1990-02-31' },
        { type: 'adult', firstName: 'Chidi', lastName: 'Okafor', dateOfBirth: '2099-01-01' },
      ],
      adultMix,
      TRAVEL,
      TODAY,
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(result.errors['passengers.0.firstName']);
      assert.ok(result.errors['passengers.0.lastName']);
      assert.ok(result.errors['passengers.0.dateOfBirth']);
      assert.ok(result.errors['passengers.1.dateOfBirth'].includes('future'));
    }
  });

  test('a mix of one adult and one infant needs exactly those types', () => {
    const mix = { adults: 1, children: 0, infants: 1 };
    const ok = checkPassengers(
      [adult('Ada'), { type: 'infant', firstName: 'Ifeoma', lastName: 'Okafor', dateOfBirth: '2026-06-01' }],
      mix,
      TRAVEL,
      TODAY,
    );
    assert.equal(ok.ok, true);
    const wrongType = checkPassengers(
      [adult('Ada'), { type: 'child', firstName: 'Ifeoma', lastName: 'Okafor', dateOfBirth: '2026-06-01' }],
      mix,
      TRAVEL,
      TODAY,
    );
    assert.equal(wrongType.ok, false);
  });

  test('non-array input and unknown types are refused without throwing', () => {
    assert.equal(checkPassengers(null, adultMix, TRAVEL, TODAY).ok, false);
    const unknown = checkPassengers([{ type: 'senior', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1950-01-01' }, adult('Chidi')], adultMix, TRAVEL, TODAY);
    assert.equal(unknown.ok, false);
  });

  test('mixTotal adds every traveller type', () => {
    assert.equal(mixTotal({ adults: 2, children: 1, infants: 1 }), 4);
  });
});

describe('quote breakdown', () => {
  const offer: Offer = {
    id: 'fixture_LOS_LHR_economy_2_ow',
    supplierPrice: { amountMinor: 136000, currency: 'USD' },
    displayPrice: { amountMinor: 204000000, currency: 'NGN' },
    expiresAtUtc: '2027-02-01T00:00:00Z',
    segments: [
      {
        origin: 'LOS', destination: 'LHR', departureUtc: '2027-02-01T08:00:00Z', arrivalUtc: '2027-02-01T15:05:00Z',
        departureTimeZone: 'Africa/Lagos', arrivalTimeZone: 'Europe/London', carrier: 'MK', flightNumber: '110',
      },
    ],
  };

  test('shows the fare and the fee and never presents unconfirmed taxes as zero', () => {
    const breakdown = quoteBreakdown(offer);
    assert.equal(breakdown.currency, 'NGN');
    assert.equal(breakdown.fareMinor, 204000000);
    assert.equal(breakdown.serviceFeeMinor, 0);
    assert.equal(breakdown.totalMinor, 204000000);
    assert.equal(breakdown.taxes, 'not_confirmed');
    const taxLine = breakdown.lines.find((line) => line.label === 'Taxes and airline charges');
    assert.equal(taxLine?.value, 'Not confirmed by the airline');
    assert.ok(breakdown.lines.some((line) => line.label.startsWith('Total fare')));
  });
});
