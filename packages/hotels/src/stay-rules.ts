// Whether a group fits a booking of one or more rooms of one room type. A booking can hold up to MAX_ROOMS rooms, each
// with its own adults and children. The guests may be split across the rooms in any way that keeps every room within its
// rule, so the check searches the possible splits instead of only checking totals. For one room it is the same rule as
// isOccupancyAllowed (occupancy.ts).

import { isValidOccupancyRule, type OccupancyRule } from './occupancy.ts';

export const MAX_ROOMS = 4;
export const MAX_GUESTS = 8;

export function isRoomCount(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_ROOMS;
}

export function isStayAllowed(rule: OccupancyRule, rooms: number, adults: number, childAges: readonly number[]): boolean {
  if (!isValidOccupancyRule(rule)) return false;
  if (!isRoomCount(rooms)) return false;
  if (!Number.isInteger(adults) || adults < 1) return false;
  for (const age of childAges) {
    if (!Number.isInteger(age) || age < 0 || age > 17) return false;
    if (rule.childMaxAge === undefined || age > rule.childMaxAge) return false;
  }
  const children = childAges.length;
  if (adults < rooms * rule.minAdults || adults > rooms * rule.maxAdults) return false;
  if (children > rooms * rule.maxChildren) return false;
  if (adults + children > rooms * rule.maxOccupancy) return false;

  // Every room's (adults, children) pair, reachable after placing rooms one at a time. Children share one age rule,
  // so only their count matters. The stay fits when the exact totals are reachable.
  let reachable = new Set<string>(['0,0']);
  for (let room = 0; room < rooms; room += 1) {
    const next = new Set<string>();
    for (const key of reachable) {
      const [sumAdults, sumChildren] = key.split(',').map(Number) as [number, number];
      for (let a = rule.minAdults; a <= rule.maxAdults && sumAdults + a <= adults; a += 1) {
        for (let c = 0; c <= rule.maxChildren && sumChildren + c <= children && a + c <= rule.maxOccupancy; c += 1) {
          next.add(`${sumAdults + a},${sumChildren + c}`);
        }
      }
    }
    reachable = next;
  }
  return reachable.has(`${adults},${children}`);
}
