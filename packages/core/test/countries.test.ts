import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { ISO_COUNTRIES, isKnownCountry, countryName } from '../src/countries.ts';
import { COUNTRIES } from '../src/phone.ts';
import { validatePassenger } from '../src/passenger.ts';
import { validateTravelDocument } from '../src/travel-document.ts';

describe('ISO 3166-1 country list', () => {
  test('holds the 249 officially assigned alpha-2 codes, each once, in upper case, with a name', () => {
    assert.equal(ISO_COUNTRIES.length, 249);
    assert.equal(new Set(ISO_COUNTRIES.map((c) => c.iso)).size, 249);
    for (const country of ISO_COUNTRIES) {
      assert.match(country.iso, /^[A-Z]{2}$/);
      assert.ok(country.name.length > 0, country.iso);
    }
  });

  test('includes countries the old ten-country subset did not, such as Kenya and Japan', () => {
    assert.equal(isKnownCountry('KE'), true);
    assert.equal(isKnownCountry('JP'), true);
    assert.equal(countryName('KE'), 'Kenya');
  });

  test('refuses unassigned codes, names and lower-case codes', () => {
    assert.equal(isKnownCountry('ZZ'), false);
    assert.equal(isKnownCountry('XX'), false);
    assert.equal(isKnownCountry('Nigeria'), false);
    assert.equal(isKnownCountry('ng'), false);
  });

  test('the phone module exposes the same list, so every consumer agrees', () => {
    assert.equal(COUNTRIES, ISO_COUNTRIES);
    for (const country of COUNTRIES) assert.equal(isKnownCountry(country.iso), true);
  });
});

describe('nationality and document country use the same list', () => {
  const travel = '2026-12-01';
  const adult = { firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-14' };

  test('a country outside the old subset is a valid nationality', () => {
    assert.equal(validatePassenger({ ...adult, nationality: 'KE' }, travel).valid, true);
  });

  test('an unassigned code is refused as a nationality', () => {
    const result = validatePassenger({ ...adult, nationality: 'ZZ' }, travel);
    assert.equal(result.valid, false);
    assert.match(result.errors.join(' '), /ISO 3166-1 list/);
  });

  test('the issuing country of a travel document uses the same list', () => {
    const doc = (issuingCountry: string) => validateTravelDocument({ number: 'A1234567', issuingCountry, expiryDate: '2030-01-01' }, '2026-11-28');
    assert.equal(doc('KE').errors.issuingCountry, undefined);
    assert.ok(doc('ZZ').errors.issuingCountry);
  });
});
