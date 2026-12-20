// Stay pricing in integer minor units. Adapted from calculateAccommodationStayPrice in lib/accommodation-pricing.ts of
// Open Travel Platform (MIT, Copyright (c) 2026 Eduardo Yauri). Changed for GO: no floating-point arithmetic (the
// reference rounds with floats), amounts are safe integers in the currency's minor unit, and each line is shown so the
// customer sees the breakdown. Seasonal and percentage rules are not in this slice.

import { isKnownCurrencyCode, type CurrencyCode } from '../../core/src/money.ts';
import { isStayAllowed } from './stay-rules.ts';
import { isValidOccupancyRule, type OccupancyRule } from './occupancy.ts';
import { nightsBetween } from './nights.ts';

export interface RoomType {
  id: string;
  name: string;
  nightlyRateMinor: number; // per room, per night, in the property's currency
  childNightlyRateMinor: number; // per child, per night; 0 when children are included in the room rate
  occupancy: OccupancyRule;
}

export interface StayRequest {
  room: RoomType;
  currency: CurrencyCode;
  checkIn: string;
  checkOut: string;
  adults: number;
  childAges: readonly number[];
  rooms?: number; // defaults to one room
}

export interface PriceLine {
  label: string;
  amountMinor: number;
}

export type StayPrice =
  | { ok: true; currency: CurrencyCode; nights: number; rooms: number; totalMinor: number; lines: PriceLine[] }
  | { ok: false; reason: 'dates' | 'occupancy' | 'rate' | 'currency' };

const isMinor = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export function priceStay(request: StayRequest): StayPrice {
  if (!isKnownCurrencyCode(request.currency)) return { ok: false, reason: 'currency' };
  const nights = nightsBetween(request.checkIn, request.checkOut);
  if (nights === null) return { ok: false, reason: 'dates' };
  const rooms = request.rooms ?? 1;
  if (!isValidOccupancyRule(request.room.occupancy)) return { ok: false, reason: 'occupancy' };
  if (!isStayAllowed(request.room.occupancy, rooms, request.adults, request.childAges)) return { ok: false, reason: 'occupancy' };
  if (!isMinor(request.room.nightlyRateMinor) || !isMinor(request.room.childNightlyRateMinor)) return { ok: false, reason: 'rate' };

  const nightWord = nights === 1 ? 'night' : 'nights';
  const roomMinor = request.room.nightlyRateMinor * nights * rooms;
  const children = request.childAges.length;
  const childMinor = request.room.childNightlyRateMinor * nights * children;
  const totalMinor = roomMinor + childMinor;
  if (!Number.isSafeInteger(roomMinor) || !Number.isSafeInteger(childMinor) || !Number.isSafeInteger(totalMinor)) {
    return { ok: false, reason: 'rate' };
  }

  const roomLabel = rooms === 1 ? `${request.room.name}, ${nights} ${nightWord}` : `${request.room.name}, ${rooms} rooms, ${nights} ${nightWord}`;
  const lines: PriceLine[] = [{ label: roomLabel, amountMinor: roomMinor }];
  if (children > 0 && childMinor > 0) {
    lines.push({ label: `Children, ${children} × ${nights} ${nightWord}`, amountMinor: childMinor });
  }
  return { ok: true, currency: request.currency, nights, rooms, totalMinor, lines };
}
