// Stay dates. Dates are calendar dates (YYYY-MM-DD), never instants, so a stay does not shift with the server's time zone.
// Adapted from the date helpers in Open Travel Platform (MIT, Copyright (c) 2026 Eduardo Yauri); see docs/29-reference-audit.md.

export const MAX_NIGHTS = 28;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function addIsoDays(value: string, days: number): string | null {
  if (!isIsoDate(value) || !Number.isInteger(days)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The number of nights from check-in to check-out, or null when the dates do not describe a stay GO can price.
export function nightsBetween(checkIn: string, checkOut: string): number | null {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut)) return null;
  const start = Date.parse(`${checkIn}T00:00:00.000Z`);
  const end = Date.parse(`${checkOut}T00:00:00.000Z`);
  const nights = Math.round((end - start) / 86_400_000);
  if (!Number.isInteger(nights) || nights < 1 || nights > MAX_NIGHTS) return null;
  return nights;
}
