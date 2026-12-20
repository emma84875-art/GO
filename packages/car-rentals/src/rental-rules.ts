// Car rental rules, driven by a RentalPolicy. Nothing here is a universal rule: the minimum age, the licence-holding period,
// the permitted licence countries, the additional-driver limit, the rental length and the branch hours all come from the
// policy configured for a rental provider and vehicle class (see the car_rental_policies table in the migration). Pure: no
// I/O, so the browser runs the same code (scripts/vendor-web.mjs). The database enforces the same policy again at booking.

import { addIsoDays, isIsoDate } from '../../hotels/src/nights.ts';

export const VEHICLE_CLASSES = ['economy', 'compact', 'suv', 'people_carrier'] as const;
export type VehicleClass = (typeof VEHICLE_CLASSES)[number];

export interface RentalPolicy {
  readonly providerId: string;
  readonly vehicleClass: VehicleClass;
  readonly minDriverAge: number;
  readonly youngDriverMaxAge: number | null; // drivers from minDriverAge up to this age pay the young driver fee; null: none
  readonly minLicenceMonths: number;
  readonly licenceCountries: readonly string[];
  readonly maxAdditionalDrivers: number;
  readonly maxRentalDays: number;
  readonly maxAdvanceDays: number;
  readonly branchOpen: string; // HH:MM, half-hour grid
  readonly branchClose: string;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):(00|30)$/;
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} '.-]{0,49}$/u;
const LICENCE_NUMBER_PATTERN = /^[A-Za-z0-9]{5,20}$/;

export function isBranchTime(value: unknown, policy: RentalPolicy): value is string {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) return false;
  return value >= policy.branchOpen && value <= policy.branchClose;
}

// Minutes for a local date and time, read as if UTC. Only differences are used, so no time zone is needed here.
function localMinutes(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

// Hours from pickup to return, or null when a date or time is not valid or the return is not after the pickup.
export function rentalHours(pickupDate: string, pickupTime: string, returnDate: string, returnTime: string, policy: RentalPolicy): number | null {
  if (!isIsoDate(pickupDate) || !isIsoDate(returnDate) || !isBranchTime(pickupTime, policy) || !isBranchTime(returnTime, policy)) return null;
  const minutes = localMinutes(returnDate, returnTime) - localMinutes(pickupDate, pickupTime);
  return minutes > 0 ? minutes / 60 : null;
}

// Rentals are charged by the day, rounded up, with a minimum of one day.
export function billableDays(hours: number): number {
  return Math.max(1, Math.ceil(hours / 24));
}

// Whole years between a date of birth and a date, or null when either is not a date.
export function ageOn(dateOfBirth: string, onDate: string): number | null {
  if (!isIsoDate(dateOfBirth) || !isIsoDate(onDate)) return null;
  const [y1, m1, d1] = dateOfBirth.split('-').map(Number);
  const [y2, m2, d2] = onDate.split('-').map(Number);
  let age = y2 - y1;
  if (m2 < m1 || (m2 === m1 && d2 < d1)) age -= 1;
  return age;
}

// Whole months from one date to another, or null when either is not a date.
export function wholeMonthsBetween(from: string, to: string): number | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return null;
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1) months -= 1;
  return months;
}

// The same day, `months` months earlier or later. The day is kept, or moved to the last day of a shorter month.
export function addMonths(value: string, months: number): string | null {
  if (!isIsoDate(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export interface DriverInput {
  role: 'lead' | 'additional';
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  licenceNumber: string;
  licenceCountry: string;
  licenceIssuedOn: string;
  licenceExpiresOn: string;
}

export interface RentalDates {
  pickupDate: string;
  returnDate: string;
  today: string;
}

// The derived facts the database enforces and compares. Only these leave the driver's sensitive details behind.
export interface DriverFacts {
  role: 'lead' | 'additional';
  ageAtPickup: number;
  licenceMonthsAtPickup: number;
  licenceCountry: string;
  licenceValidOnReturn: boolean;
  youngDriver: boolean;
}

export function isYoungDriver(age: number, policy: RentalPolicy): boolean {
  return policy.youngDriverMaxAge !== null && age >= policy.minDriverAge && age <= policy.youngDriverMaxAge;
}

// The errors for one driver, keyed by field name. An empty object means the driver is eligible under the policy.
export function driverErrors(driver: DriverInput, dates: RentalDates, policy: RentalPolicy): Record<string, string> {
  const errors: Record<string, string> = {};
  const first = driver.firstName.trim();
  const last = driver.lastName.trim();
  if (!NAME_PATTERN.test(first)) errors.firstName = 'Enter the first name, as it appears on the licence.';
  if (!NAME_PATTERN.test(last)) errors.lastName = 'Enter the last name, as it appears on the licence.';

  if (!isIsoDate(driver.dateOfBirth) || driver.dateOfBirth > dates.today) {
    errors.dateOfBirth = 'Enter a valid date of birth.';
  } else {
    const age = ageOn(driver.dateOfBirth, dates.pickupDate);
    if (age !== null && age < policy.minDriverAge) errors.dateOfBirth = `The driver must be at least ${policy.minDriverAge} on the pickup date.`;
  }

  if (!LICENCE_NUMBER_PATTERN.test(driver.licenceNumber.trim())) errors.licenceNumber = 'Enter the licence number, 5 to 20 letters or digits.';
  if (!policy.licenceCountries.includes(driver.licenceCountry)) {
    errors.licenceCountry = `Choose a licence country this provider accepts: ${policy.licenceCountries.join(' or ')}.`;
  }

  if (!isIsoDate(driver.licenceIssuedOn) || driver.licenceIssuedOn > dates.today) {
    errors.licenceIssuedOn = 'Enter the date the licence was issued. It cannot be in the future.';
  } else {
    const months = wholeMonthsBetween(driver.licenceIssuedOn, dates.pickupDate);
    if (months !== null && months < policy.minLicenceMonths) {
      errors.licenceIssuedOn = `The licence must have been held for at least ${policy.minLicenceMonths} months at pickup.`;
    }
  }

  if (!isIsoDate(driver.licenceExpiresOn)) {
    errors.licenceExpiresOn = 'Enter the date the licence expires.';
  } else if (driver.licenceExpiresOn < dates.returnDate) {
    errors.licenceExpiresOn = 'The licence must still be valid on the return date.';
  } else if (isIsoDate(driver.licenceIssuedOn) && driver.licenceIssuedOn > driver.licenceExpiresOn) {
    errors.licenceExpiresOn = 'The expiry date cannot be before the issue date.';
  }
  return errors;
}

// Derived facts for an eligible driver, or null when a date is not valid. Call after driverErrors is empty.
export function driverFacts(driver: DriverInput, dates: RentalDates, policy: RentalPolicy): DriverFacts | null {
  const age = ageOn(driver.dateOfBirth, dates.pickupDate);
  const months = wholeMonthsBetween(driver.licenceIssuedOn, dates.pickupDate);
  if (age === null || months === null) return null;
  return {
    role: driver.role,
    ageAtPickup: age,
    licenceMonthsAtPickup: months,
    licenceCountry: driver.licenceCountry,
    licenceValidOnReturn: isIsoDate(driver.licenceExpiresOn) && driver.licenceExpiresOn >= dates.returnDate,
    youngDriver: isYoungDriver(age, policy),
  };
}

// The whole set of drivers: exactly one lead renter, then no more than the policy's additional driver limit.
// Keys are "drivers" (set-level), "lead", or "additional-N" (1-based position among additional drivers).
export function driversErrors(drivers: readonly DriverInput[], dates: RentalDates, policy: RentalPolicy): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  const leads = drivers.filter((driver) => driver.role === 'lead').length;
  const additional = drivers.filter((driver) => driver.role === 'additional');
  const setErrors: Record<string, string> = {};
  if (leads !== 1) setErrors.lead = 'Add one lead renter.';
  if (additional.length > policy.maxAdditionalDrivers) setErrors.additional = `Add no more than ${policy.maxAdditionalDrivers} additional drivers.`;
  if (Object.keys(setErrors).length > 0) out.drivers = setErrors;
  drivers.forEach((driver) => {
    const key = driver.role === 'lead' ? 'lead' : `additional-${additional.indexOf(driver) + 1}`;
    const errors = driverErrors(driver, dates, policy);
    if (Object.keys(errors).length > 0) out[key] = errors;
  });
  return out;
}

// The rental dates: both valid, the return after the pickup, within the policy's rental length and advance window.
export function rentalDateErrors(pickupDate: string, pickupTime: string, returnDate: string, returnTime: string, today: string, policy: RentalPolicy): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!isIsoDate(pickupDate)) errors.pickupDate = 'Enter a valid pickup date.';
  else if (pickupDate < today) errors.pickupDate = 'The pickup date cannot be in the past.';
  else if (pickupDate > (addIsoDays(today, policy.maxAdvanceDays) ?? today)) errors.pickupDate = 'The pickup date is too far ahead. Choose a date within a year.';
  if (!isBranchTime(pickupTime, policy)) errors.pickupTime = `Choose a pickup time on the half hour between ${policy.branchOpen} and ${policy.branchClose}.`;
  if (!isIsoDate(returnDate)) errors.returnDate = 'Enter a valid return date.';
  if (!isBranchTime(returnTime, policy)) errors.returnTime = `Choose a return time on the half hour between ${policy.branchOpen} and ${policy.branchClose}.`;
  if (Object.keys(errors).length === 0) {
    const hours = rentalHours(pickupDate, pickupTime, returnDate, returnTime, policy);
    if (hours === null) errors.returnDate = 'The return must be after the pickup.';
    else if (billableDays(hours) > policy.maxRentalDays) errors.returnDate = `A rental can be at most ${policy.maxRentalDays} days.`;
  }
  return errors;
}
