// Hotel product rules for the offer snapshot body. The envelope (currency, amount, expiry, fixture flag) is checked by
// offer-snapshot.ts. This module checks what a hotel offer must contain to be quoted: its property and room, its stay
// dates and occupancy, and its price lines, which must add up to the total. It never accepts supplier, booking, ticket
// or confirmation fields; those are refused at envelope level for every product.

import type { SnapshotIssue } from './offer-snapshot.ts';

const MAX_NIGHTS = 28;
const MAX_LINES = 6;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Body = Record<string, unknown>;

function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nightsOf(checkIn: string, checkOut: string): number | null {
  if (!ISO_DATE.test(checkIn) || !ISO_DATE.test(checkOut)) return null;
  const a = Date.parse(`${checkIn}T00:00:00.000Z`);
  const b = Date.parse(`${checkOut}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  const nights = Math.round((b - a) / 86_400_000);
  return nights >= 1 && nights <= MAX_NIGHTS ? nights : null;
}

export function hotelProductIssues(product: Record<string, unknown>): SnapshotIssue[] {
  const issues: SnapshotIssue[] = [];
  const bad = (path: string) => issues.push({ code: 'invalid_product_body', path });
  if (!isObject(product)) return [{ code: 'invalid_product_body', path: 'product' }];

  if (typeof product.offerId !== 'string' || product.offerId.length < 1 || product.offerId.length > 200) bad('product.offerId');
  if (typeof product.propertyId !== 'string' || product.propertyId.length < 1 || product.propertyId.length > 80) bad('product.propertyId');
  if (typeof product.roomTypeId !== 'string' || product.roomTypeId.length < 1 || product.roomTypeId.length > 80) bad('product.roomTypeId');

  const nights = typeof product.checkIn === 'string' && typeof product.checkOut === 'string'
    ? nightsOf(product.checkIn, product.checkOut)
    : null;
  if (nights === null) {
    bad('product.checkIn');
    bad('product.checkOut');
  } else if (product.nights !== nights) {
    bad('product.nights');
  }

  if (!Number.isInteger(product.rooms) || (product.rooms as number) < 1 || (product.rooms as number) > 4) bad('product.rooms');
  if (!Number.isInteger(product.adults) || (product.adults as number) < 1 || (product.adults as number) > 9) bad('product.adults');
  const ages = product.childAges;
  if (!Array.isArray(ages) || ages.length > 9 || ages.some((age) => !Number.isInteger(age) || age < 0 || age > 17)) {
    bad('product.childAges');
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
