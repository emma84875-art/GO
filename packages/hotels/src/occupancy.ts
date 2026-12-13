// Room occupancy rules. Adapted from lib/accommodation-rules.ts and the occupancy check in lib/accommodation-pricing.ts
// of Open Travel Platform (MIT, Copyright (c) 2026 Eduardo Yauri). Changed for GO: integer checks only, and a child
// is a traveller aged up to the room's child maximum age, with ages supplied for each child.

export interface OccupancyRule {
  minAdults: number;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  childMaxAge?: number; // required when maxChildren > 0; the oldest age that counts as a child in this room
}

export function isValidOccupancyRule(rule: OccupancyRule): boolean {
  if (!Number.isInteger(rule.minAdults) || rule.minAdults < 1) return false;
  if (!Number.isInteger(rule.maxAdults) || rule.maxAdults < rule.minAdults) return false;
  if (!Number.isInteger(rule.maxChildren) || rule.maxChildren < 0) return false;
  if (!Number.isInteger(rule.maxOccupancy) || rule.maxOccupancy < rule.maxAdults) return false;
  if (rule.maxOccupancy > rule.maxAdults + rule.maxChildren) return false;
  if (rule.maxChildren === 0) return rule.childMaxAge === undefined;
  return Number.isInteger(rule.childMaxAge) && rule.childMaxAge! >= 0 && rule.childMaxAge! <= 17;
}

// Adults and child ages must fit the room. A child age must be a whole number from 0 to 17 and at or below the room's
// child maximum age, so a 20-year-old is never priced as a child.
export function isOccupancyAllowed(rule: OccupancyRule, adults: number, childAges: readonly number[]): boolean {
  if (!isValidOccupancyRule(rule)) return false;
  if (!Number.isInteger(adults) || adults < rule.minAdults || adults > rule.maxAdults) return false;
  if (childAges.length > rule.maxChildren) return false;
  if (adults + childAges.length > rule.maxOccupancy) return false;
  for (const age of childAges) {
    if (!Number.isInteger(age) || age < 0 || age > 17) return false;
    if (rule.childMaxAge === undefined || age > rule.childMaxAge) return false;
  }
  return true;
}
