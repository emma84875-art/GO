// Unit checks for car rental driver encryption. The key is a test key. No key material, names or licence numbers are logged.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FieldCrypto } from '../../security/src/field-crypto.ts';
import { PassengerVault } from '../src/passenger-vault.ts';

const BOOKING = '00000000-0000-0000-0000-0000000000c1';
const OTHER_BOOKING = '00000000-0000-0000-0000-0000000000c2';
const DRIVER = { firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-14', licenceNumber: 'NG1234567', licenceIssuedOn: '2015-03-01', licenceExpiresOn: '2029-03-01' };

function vault(keyId = 'k1', key = randomBytes(32)) {
  return new PassengerVault(new FieldCrypto({ [keyId]: key }, keyId));
}

describe('car rental driver personal data', () => {
  test('a sealed driver opens to the same details, bound to booking and position', () => {
    const v = vault();
    const sealed = v.sealCarDriver(BOOKING, 1, DRIVER);
    assert.deepEqual(v.openCarDriver(BOOKING, 1, sealed), DRIVER);
  });

  test('no sealed value contains a name, date, or licence number in clear', () => {
    const sealed = vault().sealCarDriver(BOOKING, 1, DRIVER);
    const everything = JSON.stringify(sealed);
    for (const clear of ['Ada', 'Okafor', '1990-05-14', 'NG1234567', '2015-03-01', '2029-03-01']) {
      assert.equal(everything.includes(clear), false, `sealed output must not contain ${clear}`);
    }
  });

  test('a driver sealed for one booking does not open under another booking', () => {
    const v = vault();
    const sealed = v.sealCarDriver(BOOKING, 1, DRIVER);
    assert.throws(() => v.openCarDriver(OTHER_BOOKING, 1, sealed));
  });

  test('a driver sealed for one position does not open at another position', () => {
    const v = vault();
    const sealed = v.sealCarDriver(BOOKING, 1, DRIVER);
    assert.throws(() => v.openCarDriver(BOOKING, 2, sealed));
  });

  test('moving one field to another field of the same driver fails to open', () => {
    const v = vault();
    const sealed = v.sealCarDriver(BOOKING, 1, DRIVER);
    assert.throws(() => v.openCarDriver(BOOKING, 1, { ...sealed, lastNameSealed: sealed.firstNameSealed }));
  });

  test('invalid input is refused without echoing the value', () => {
    const v = vault();
    for (const bad of [
      { ...DRIVER, licenceNumber: 'NG-1 secret' },
      { ...DRIVER, dateOfBirth: '1990-02-31' },
      { ...DRIVER, firstName: '' },
    ]) {
      try {
        v.sealCarDriver(BOOKING, 1, bad);
        assert.fail('expected a refusal');
      } catch (error) {
        assert.ok(error instanceof RangeError);
        assert.equal(String(error.message).includes('secret'), false);
        assert.equal(String(error.message).includes('NG1234567'), false);
        assert.equal(String(error.message).includes('1990-02-31'), false);
      }
    }
  });

  test('driver positions are limited to 1 to 4', () => {
    assert.throws(() => vault().sealCarDriver(BOOKING, 0, DRIVER), RangeError);
    assert.throws(() => vault().sealCarDriver(BOOKING, 5, DRIVER), RangeError);
  });

  test('a different key cannot open a sealed driver', () => {
    const sealed = vault('k1').sealCarDriver(BOOKING, 1, DRIVER);
    assert.throws(() => vault('k1').openCarDriver(BOOKING, 1, sealed));
  });
});
