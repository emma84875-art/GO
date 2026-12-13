// Hotel search and stay input, and the result shapes the browser shows. Pure: no I/O and no catalogue, so the browser
// bundle can include this module without the development fixture data (scripts/vendor-web.mjs).

import { addIsoDays, isIsoDate, nightsBetween } from './nights.ts';
import { MAX_GUESTS, MAX_ROOMS, isRoomCount } from './stay-rules.ts';
import type { PriceLine } from './pricing.ts';

export interface HotelSearchInput {
  destinationId: string;
  checkIn: string;
  checkOut: string;
  rooms: number;
  adults: number;
  childAges: number[];
}

export type HotelSearchParse = { ok: true; input: HotelSearchInput } | { ok: false; errors: Record<string, string> };

export const MAX_ADVANCE_DAYS = 365;

// Reads a comma-separated list of child ages from a query string ("5,11"). Anything that is not a whole age is kept as
// NaN, so validation refuses it rather than silently dropping it.
export function childAgesFromQuery(value: string | null | undefined): number[] {
  if (value === null || value === undefined || value.trim() === '') return [];
  return value.split(',').map((part) => (/^\d{1,2}$/.test(part.trim()) ? Number(part.trim()) : Number.NaN));
}

export interface HotelStay {
  checkIn: string;
  checkOut: string;
  rooms: number;
  adults: number;
  childAges: number[];
}

// The stay part of a search or a quote: dates, rooms and guests. `today` is the business date in Lagos (YYYY-MM-DD).
export function parseStay(raw: Record<string, unknown>, today: string): { ok: true; stay: HotelStay } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const checkIn = typeof raw.checkIn === 'string' ? raw.checkIn : '';
  const checkOut = typeof raw.checkOut === 'string' ? raw.checkOut : '';
  if (!isIsoDate(checkIn)) errors.checkIn = 'Enter a valid check-in date.';
  else if (checkIn < today) errors.checkIn = 'Check-in cannot be in the past.';
  else if (checkIn > (addIsoDays(today, MAX_ADVANCE_DAYS) ?? today)) errors.checkIn = 'Check-in is too far ahead. Choose a date within a year.';
  if (!isIsoDate(checkOut)) errors.checkOut = 'Enter a valid check-out date.';
  else if (isIsoDate(checkIn) && nightsBetween(checkIn, checkOut) === null) errors.checkOut = 'Check-out must be 1 to 28 nights after check-in.';

  const rooms = raw.rooms;
  if (!isRoomCount(rooms)) errors.rooms = `Choose between 1 and ${MAX_ROOMS} rooms.`;

  const adults = raw.adults;
  if (!Number.isInteger(adults) || (adults as number) < 1 || (adults as number) > MAX_GUESTS) {
    errors.adults = `Choose between 1 and ${MAX_GUESTS} adults.`;
  }

  const childAges = Array.isArray(raw.childAges) ? raw.childAges : [];
  if (!Array.isArray(raw.childAges) && raw.childAges !== undefined) errors.childAges = 'Enter the age of each child.';
  else if (childAges.some((age) => !Number.isInteger(age) || (age as number) < 0 || (age as number) > 17)) {
    errors.childAges = 'Each child must be aged 0 to 17.';
  } else if (childAges.length > MAX_GUESTS) {
    errors.childAges = `Choose no more than ${MAX_GUESTS} children.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    stay: { checkIn, checkOut, rooms: rooms as number, adults: adults as number, childAges: (childAges as number[]).slice() },
  };
}

// A destination id's shape. Whether the destination exists is checked by the server against the catalogue.
export const DESTINATION_ID_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

// The search form: a destination plus the stay. `today` is the business date in Lagos (YYYY-MM-DD).
export function parseHotelSearch(raw: Record<string, unknown>, today: string): HotelSearchParse {
  const errors: Record<string, string> = {};
  const destinationId = typeof raw.destinationId === 'string' ? raw.destinationId : '';
  if (!DESTINATION_ID_PATTERN.test(destinationId)) errors.destinationId = 'Choose a destination.';
  const stay = parseStay(raw, today);
  if (!stay.ok) Object.assign(errors, stay.errors);
  if (Object.keys(errors).length > 0 || !stay.ok) return { ok: false, errors };
  return { ok: true, input: { destinationId, ...stay.stay } };
}

export interface RoomResult {
  roomTypeId: string;
  roomName: string;
  description: string;
  offerId: string; // the fixture offer id for this room and stay; the quote is priced again on the server
  available: boolean;
  remainingRooms: number;
  nights: number;
  rooms: number;
  totalMinor: number;
  currency: string;
  lines: PriceLine[];
  reason: 'available' | 'sold_out' | null;
}

export interface PropertyResult {
  propertyId: string;
  name: string;
  city: string;
  countryCode: string;
  starRating: number;
  description: string;
  checkInTime: string;
  checkOutTime: string;
  amenities: readonly string[];
  cancellation: string;
  currency: string;
  // The lowest total for a room that is available for this stay, or null when none is.
  fromTotalMinor: number | null;
  rooms: RoomResult[];
  isFixture: true;
}
