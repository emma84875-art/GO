// Passenger personal data, encrypted before it is stored (Phase 19.2, docs/26, section 6).
//
// Only the two fields the owner named are sealed here: first and last name, and date of birth. Nationality and any other
// field are not part of this module, so they are not stored by it. Each value is encrypted with AES-256-GCM under a key
// from the caller's keyring (packages/security FieldCrypto). The key never enters the database. Each ciphertext is bound
// to its booking, passenger position and field through the authenticated data, so a value copied to another row or field
// does not decrypt.
//
// This module is a primitive. No code path stores passenger data yet, because booking creation is not connected
// (docs/26, section 5). Live use requires the table change in docs/26, section 6.

import { FieldCrypto } from '../../security/src/field-crypto.ts';

export interface PassengerDetails {
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth: string; // YYYY-MM-DD
}

export interface SealedPassenger {
  readonly firstNameSealed: string;
  readonly lastNameSealed: string;
  readonly dateOfBirthSealed: string;
}

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} '.-]{0,99}$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function checkName(name: string): void {
  if (!NAME_PATTERN.test(name.trim())) {
    throw new RangeError('names must be 1 to 100 letters, spaces, apostrophes, periods or hyphens');
  }
}

function checkDetails(details: PassengerDetails): void {
  checkName(details.firstName);
  checkName(details.lastName);
  // The round trip rejects dates that JavaScript would roll over, such as 1990-02-31.
  const parsed = DATE_PATTERN.test(details.dateOfBirth) ? new Date(`${details.dateOfBirth}T00:00:00Z`) : null;
  if (parsed === null || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== details.dateOfBirth) {
    throw new RangeError('date of birth must be a real date in YYYY-MM-DD form');
  }
}

export class PassengerVault {
  readonly #crypto: FieldCrypto;

  constructor(crypto: FieldCrypto) {
    this.#crypto = crypto;
  }

  seal(bookingId: string, passengerIndex: number, details: PassengerDetails): SealedPassenger {
    checkDetails(details);
    const base = `passenger:${bookingId}:${passengerIndex}`;
    return {
      firstNameSealed: this.#crypto.encrypt(details.firstName.trim(), `${base}:first_name`),
      lastNameSealed: this.#crypto.encrypt(details.lastName.trim(), `${base}:last_name`),
      dateOfBirthSealed: this.#crypto.encrypt(details.dateOfBirth, `${base}:date_of_birth`),
    };
  }

  // The lead guest of a hotel booking: a name only. Bound to the booking's lead position, so a value cannot be moved to a
  // flight passenger row or another booking.
  sealLeadGuest(bookingId: string, names: { firstName: string; lastName: string }): { firstNameSealed: string; lastNameSealed: string } {
    checkName(names.firstName);
    checkName(names.lastName);
    const base = `guest:${bookingId}:lead`;
    return {
      firstNameSealed: this.#crypto.encrypt(names.firstName.trim(), `${base}:first_name`),
      lastNameSealed: this.#crypto.encrypt(names.lastName.trim(), `${base}:last_name`),
    };
  }

  openLeadGuest(bookingId: string, sealed: { firstNameSealed: string; lastNameSealed: string }): { firstName: string; lastName: string } {
    const base = `guest:${bookingId}:lead`;
    return {
      firstName: this.#crypto.decrypt(sealed.firstNameSealed, `${base}:first_name`),
      lastName: this.#crypto.decrypt(sealed.lastNameSealed, `${base}:last_name`),
    };
  }

  // Car rental drivers: see sealCarDriverWith. Exposed here so every sealed personal field shares one vault.
  sealCarDriver(bookingId: string, position: number, details: CarDriverDetails): SealedCarDriver {
    return sealCarDriverWith(this.#crypto, bookingId, position, details);
  }

  openCarDriver(bookingId: string, position: number, sealed: SealedCarDriver): CarDriverDetails {
    return openCarDriverWith(this.#crypto, bookingId, position, sealed);
  }

  // Names only, for the trip view. Licence and date fields are never opened for a trip.
  openCarDriverName(bookingId: string, position: number, sealed: { firstNameSealed: string; lastNameSealed: string }): { firstName: string; lastName: string } {
    return {
      firstName: this.#crypto.decrypt(sealed.firstNameSealed, carDriverAad(bookingId, position, 'first_name')),
      lastName: this.#crypto.decrypt(sealed.lastNameSealed, carDriverAad(bookingId, position, 'last_name')),
    };
  }

  open(bookingId: string, passengerIndex: number, sealed: SealedPassenger): PassengerDetails {
    const base = `passenger:${bookingId}:${passengerIndex}`;
    return {
      firstName: this.#crypto.decrypt(sealed.firstNameSealed, `${base}:first_name`),
      lastName: this.#crypto.decrypt(sealed.lastNameSealed, `${base}:last_name`),
      dateOfBirth: this.#crypto.decrypt(sealed.dateOfBirthSealed, `${base}:date_of_birth`),
    };
  }
}

// Car rental drivers (docs/31). Every sensitive driver field is sealed, bound to the booking and to the driver's position
// (1 is the lead renter). Only derived facts (age, licence months, country, validity) are stored in clear, so the database
// can enforce the rental policy without holding the details themselves.
export interface CarDriverDetails {
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth: string; // YYYY-MM-DD
  readonly licenceNumber: string;
  readonly licenceIssuedOn: string; // YYYY-MM-DD
  readonly licenceExpiresOn: string; // YYYY-MM-DD
}

export interface SealedCarDriver {
  readonly firstNameSealed: string;
  readonly lastNameSealed: string;
  readonly dateOfBirthSealed: string;
  readonly licenceNumberSealed: string;
  readonly licenceIssuedSealed: string;
  readonly licenceExpiresSealed: string;
}

const LICENCE_NUMBER_VAULT_PATTERN = /^[A-Za-z0-9]{5,20}$/;
const CAR_DRIVER_FIELDS = ['first_name', 'last_name', 'date_of_birth', 'licence_number', 'licence_issued', 'licence_expires'] as const;

function checkRealDate(value: string, label: string): void {
  const parsed = DATE_PATTERN.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (parsed === null || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new RangeError(`${label} must be a real date in YYYY-MM-DD form`);
  }
}

function checkCarDriver(details: CarDriverDetails): void {
  checkName(details.firstName);
  checkName(details.lastName);
  checkRealDate(details.dateOfBirth, 'date of birth');
  if (!LICENCE_NUMBER_VAULT_PATTERN.test(details.licenceNumber.trim())) {
    throw new RangeError('licence number must be 5 to 20 letters or digits');
  }
  checkRealDate(details.licenceIssuedOn, 'licence issue date');
  checkRealDate(details.licenceExpiresOn, 'licence expiry date');
}

function carDriverAad(bookingId: string, position: number, field: (typeof CAR_DRIVER_FIELDS)[number]): string {
  if (!Number.isInteger(position) || position < 1 || position > 4) throw new RangeError('driver position must be 1 to 4');
  return `car-driver:${bookingId}:${position}:${field}`;
}

export function sealCarDriverWith(crypto: FieldCrypto, bookingId: string, position: number, details: CarDriverDetails): SealedCarDriver {
  checkCarDriver(details);
  const seal = (value: string, field: (typeof CAR_DRIVER_FIELDS)[number]) => crypto.encrypt(value, carDriverAad(bookingId, position, field));
  return {
    firstNameSealed: seal(details.firstName.trim(), 'first_name'),
    lastNameSealed: seal(details.lastName.trim(), 'last_name'),
    dateOfBirthSealed: seal(details.dateOfBirth, 'date_of_birth'),
    licenceNumberSealed: seal(details.licenceNumber.trim(), 'licence_number'),
    licenceIssuedSealed: seal(details.licenceIssuedOn, 'licence_issued'),
    licenceExpiresSealed: seal(details.licenceExpiresOn, 'licence_expires'),
  };
}

export function openCarDriverWith(crypto: FieldCrypto, bookingId: string, position: number, sealed: SealedCarDriver): CarDriverDetails {
  const open = (value: string, field: (typeof CAR_DRIVER_FIELDS)[number]) => crypto.decrypt(value, carDriverAad(bookingId, position, field));
  return {
    firstName: open(sealed.firstNameSealed, 'first_name'),
    lastName: open(sealed.lastNameSealed, 'last_name'),
    dateOfBirth: open(sealed.dateOfBirthSealed, 'date_of_birth'),
    licenceNumber: open(sealed.licenceNumberSealed, 'licence_number'),
    licenceIssuedOn: open(sealed.licenceIssuedSealed, 'licence_issued'),
    licenceExpiresOn: open(sealed.licenceExpiresSealed, 'licence_expires'),
  };
}
