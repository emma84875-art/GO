import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, ageOn, billableDays, driverErrors, driverFacts, driversErrors, isBranchTime, isYoungDriver, rentalDateErrors, rentalHours, wholeMonthsBetween } from '../src/rental-rules.ts';
import { findPolicy, FIXTURE_PROVIDER_ID } from '../src/catalogue.ts';
import type { DriverInput, RentalPolicy } from '../src/rental-rules.ts';

const economy = findPolicy(FIXTURE_PROVIDER_ID, 'economy') as RentalPolicy;
const suv = findPolicy(FIXTURE_PROVIDER_ID, 'suv') as RentalPolicy;
const TODAY = '2027-01-10';
const base: DriverInput = { role: 'lead', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-04', licenceNumber: 'NG1234567', licenceCountry: 'NG', licenceIssuedOn: '2015-03-01', licenceExpiresOn: '2029-03-01' };
const dates = { pickupDate: '2027-03-01', returnDate: '2027-03-04', today: TODAY };

test('branch times follow the policy: half hours inside the branch hours', () => {
  assert.equal(isBranchTime('06:00', economy), true);
  assert.equal(isBranchTime('22:00', economy), true);
  assert.equal(isBranchTime('09:15', economy), false);
  assert.equal(isBranchTime('05:30', economy), false);
  assert.equal(isBranchTime('9:00', economy), false);
});

test('rental hours and billable days round up with a one-day minimum', () => {
  assert.equal(rentalHours('2027-03-01', '09:00', '2027-03-01', '17:00', economy), 8);
  assert.equal(billableDays(8), 1);
  assert.equal(billableDays(24), 1);
  assert.equal(billableDays(24.5), 2);
  assert.equal(rentalHours('2027-03-02', '09:00', '2027-03-01', '17:00', economy), null);
  assert.equal(rentalHours('2027-03-01', '09:00', '2027-03-01', '09:00', economy), null);
});

test('age and whole months are counted on the pickup date', () => {
  assert.equal(ageOn('2006-03-10', '2027-03-09'), 20);
  assert.equal(ageOn('2006-03-10', '2027-03-10'), 21);
  assert.equal(ageOn('bad', '2027-03-10'), null);
  assert.equal(wholeMonthsBetween('2015-03-01', '2027-03-01'), 144);
  assert.equal(wholeMonthsBetween('2026-03-02', '2027-03-01'), 11);
});

test('addMonths keeps the day, clamping to the end of a shorter month', () => {
  assert.equal(addMonths('2028-02-29', -12), '2027-02-28');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2027-03-01', -12), '2026-03-01');
});

test('a valid lead driver has no errors and yields facts', () => {
  assert.deepEqual(driverErrors(base, dates, economy), {});
  assert.deepEqual(driverFacts(base, dates, economy), { role: 'lead', ageAtPickup: 36, licenceMonthsAtPickup: 144, licenceCountry: 'NG', licenceValidOnReturn: true, youngDriver: false });
});

test('the minimum age comes from the policy, so the same driver can pass one class and fail another', () => {
  const twentyThree = { ...base, dateOfBirth: '2003-12-01', licenceIssuedOn: '2022-01-01' };
  assert.deepEqual(driverErrors(twentyThree, dates, economy), {});
  assert.match(driverErrors(twentyThree, dates, suv).dateOfBirth, /at least 25/);
});

test('a young driver is flagged by the policy age band', () => {
  const young = { ...base, dateOfBirth: '2003-02-01', licenceIssuedOn: '2022-01-01' };
  assert.equal(driverFacts(young, dates, economy)?.youngDriver, true);
  assert.equal(isYoungDriver(25, economy), false);
  assert.equal(isYoungDriver(22, suv), false);
});

test('the licence-holding period comes from the policy', () => {
  const twentyMonths = { ...base, licenceIssuedOn: '2025-06-01' };
  assert.deepEqual(driverErrors(twentyMonths, dates, economy), {});
  assert.match(driverErrors(twentyMonths, dates, suv).licenceIssuedOn, /24 months/);
  const nineMonths = { ...base, licenceIssuedOn: '2026-06-01' };
  assert.match(driverErrors(nineMonths, dates, economy).licenceIssuedOn, /12 months/);
});

test('a licence that expires before the return date is refused, and recorded as invalid for the return', () => {
  const expiring = { ...base, licenceExpiresOn: '2027-03-03' };
  assert.match(driverErrors(expiring, dates, economy).licenceExpiresOn, /valid on the return date/);
});

test('licence countries come from the policy', () => {
  const restricted = { ...economy, licenceCountries: ['GB'] };
  assert.match(driverErrors(base, dates, restricted).licenceCountry, /GB/);
  assert.match(driverErrors({ ...base, licenceCountry: 'US' }, dates, economy).licenceCountry, /NG or GB/);
});

test('a licence number must be 5 to 20 letters or digits', () => {
  assert.ok(driverErrors({ ...base, licenceNumber: 'AB-12' }, dates, economy).licenceNumber);
});

test('a future date of birth or licence issue date is refused', () => {
  assert.ok(driverErrors({ ...base, dateOfBirth: '2028-01-01' }, dates, economy).dateOfBirth);
  assert.ok(driverErrors({ ...base, licenceIssuedOn: '2028-01-01' }, dates, economy).licenceIssuedOn);
});

test('exactly one lead renter, and the additional driver limit comes from the policy', () => {
  const additional: DriverInput = { ...base, role: 'additional', firstName: 'Tunde', lastName: 'Bello' };
  assert.deepEqual(driversErrors([base, additional], dates, economy), {});
  assert.ok(driversErrors([additional], dates, economy).drivers?.lead);
  assert.ok(driversErrors([base, base], dates, economy).drivers?.lead);
  const four = [base, additional, additional, additional, additional];
  assert.ok(driversErrors(four, dates, economy).drivers?.additional);
  assert.equal(driversErrors([base, additional, additional, additional], dates, economy).drivers, undefined);
  assert.ok(driversErrors([base, additional, additional, additional], dates, { ...economy, maxAdditionalDrivers: 2 }).drivers?.additional);
});

test('errors for an additional driver are keyed by its position', () => {
  const young: DriverInput = { ...base, role: 'additional', dateOfBirth: '2010-01-01', firstName: 'Tunde', lastName: 'Bello' };
  assert.ok(driversErrors([base, young], dates, economy)['additional-1'].dateOfBirth);
});

test('pickup dates in the past or too far ahead are refused', () => {
  assert.ok(rentalDateErrors('2027-01-01', '09:00', '2027-01-03', '09:00', TODAY, economy).pickupDate);
  assert.ok(rentalDateErrors('2029-01-01', '09:00', '2029-01-03', '09:00', TODAY, economy).pickupDate);
});

test('the rental length comes from the policy', () => {
  assert.ok(rentalDateErrors('2027-03-01', '09:00', '2027-03-30', '09:00', TODAY, economy).returnDate);
  assert.deepEqual(rentalDateErrors('2027-03-01', '09:00', '2027-03-29', '09:00', TODAY, economy), {});
  assert.ok(rentalDateErrors('2027-03-01', '09:00', '2027-03-10', '09:00', TODAY, { ...economy, maxRentalDays: 7 }).returnDate);
});

test('the return must follow the pickup and use branch times', () => {
  assert.ok(rentalDateErrors('2027-03-01', '09:00', '2027-03-01', '08:00', TODAY, economy).returnDate);
  assert.ok(rentalDateErrors('2027-03-01', '09:10', '2027-03-02', '09:00', TODAY, economy).pickupTime);
});
