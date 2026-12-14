// Car rental product rules for the offer snapshot body. The envelope (currency, amount, expiry, fixture flag) is checked by
// offer-snapshot.ts. This module checks what a car rental offer must contain to be held: its branches, vehicle, rental
// period, billable days and price lines, which must add up to the total. It also refuses any driver detail anywhere in the
// body, so personal data never reaches the offer snapshot (drivers are sealed separately, by the passenger vault).

import type { SnapshotIssue } from './offer-snapshot.ts';

const MAX_LINES = 6;
const MAX_DAYS = 28;
// Personal driver fields, by exact key. Counts such as youngDriverCount are not personal data and are allowed.
const DRIVER_KEYS = ['firstName', 'lastName', 'dateOfBirth', 'licenceNumber', 'licenceIssuedOn', 'licenceExpiresOn', 'drivers', 'driver', 'passportNumber'];
const ID = /^[a-z][a-z0-9_]{1,39}$/;

type Body = Record<string, unknown>;

function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Any driver-identifying key, at any depth, is a refusal. Returns the path of the first one found, or null.
function driverKeyPath(value: unknown, path: string): string | null {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = driverKeyPath(value[index], `${path}.${index}`);
      if (found !== null) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (DRIVER_KEYS.includes(key) || /Sealed$/.test(key)) return `${path}.${key}`;
    const found = driverKeyPath(value[key], `${path}.${key}`);
    if (found !== null) return found;
  }
  return null;
}

export function carRentalProductIssues(product: Record<string, unknown>): SnapshotIssue[] {
  const issues: SnapshotIssue[] = [];
  const bad = (path: string) => issues.push({ code: 'invalid_product_body', path });
  if (!isObject(product)) return [{ code: 'invalid_product_body', path: 'product' }];

  const leak = driverKeyPath(product, 'product');
  if (leak !== null) issues.push({ code: 'driver_data_not_allowed', path: leak });

  if (typeof product.offerId !== 'string' || product.offerId.length < 1 || product.offerId.length > 200) bad('product.offerId');
  for (const key of ['locationId', 'returnLocationId', 'modelId']) {
    if (typeof product[key] !== 'string' || !ID.test(product[key] as string)) bad(`product.${key}`);
  }
  if (!['economy', 'compact', 'suv', 'people_carrier'].includes(product.vehicleClass as string)) bad('product.vehicleClass');
  if (typeof product.pickupAtUtc !== 'string' || Number.isNaN(Date.parse(product.pickupAtUtc))) bad('product.pickupAtUtc');
  if (typeof product.returnAtUtc !== 'string' || Number.isNaN(Date.parse(product.returnAtUtc))) bad('product.returnAtUtc');
  if (typeof product.pickupAtUtc === 'string' && typeof product.returnAtUtc === 'string'
      && Date.parse(product.returnAtUtc) <= Date.parse(product.pickupAtUtc)) {
    bad('product.returnAtUtc');
  }
  if (!Number.isInteger(product.billableDays) || (product.billableDays as number) < 1 || (product.billableDays as number) > MAX_DAYS) {
    bad('product.billableDays');
  }
  if (typeof product.includeFullCover !== 'boolean') bad('product.includeFullCover');
  if (typeof product.oneWay !== 'boolean') bad('product.oneWay');
  if (product.oneWay === true && product.locationId === product.returnLocationId) bad('product.oneWay');
  if (product.oneWay === false && product.locationId !== product.returnLocationId) bad('product.oneWay');
  if (!Number.isInteger(product.youngDriverCount) || (product.youngDriverCount as number) < 0 || (product.youngDriverCount as number) > 4) {
    bad('product.youngDriverCount');
  }

  const lines = product.lines;
  let lineTotal = 0;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > MAX_LINES) {
    bad('product.lines');
  } else {
    lines.forEach((line, index) => {
      const path = `product.lines.${index}`;
      if (!isObject(line) || typeof line.label !== 'string' || line.label.length < 1 || line.label.length > 120) {
        bad(`${path}.label`);
        return;
      }
      if (!Number.isSafeInteger(line.amountMinor) || (line.amountMinor as number) < 0) {
        bad(`${path}.amountMinor`);
        return;
      }
      lineTotal += line.amountMinor as number;
    });
    if (issues.length === 0 && product.totalMinor !== undefined && product.totalMinor !== lineTotal) bad('product.totalMinor');
  }
  return issues;
}
