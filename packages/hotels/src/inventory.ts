// Room inventory by date range. Adapted from accommodationInventoryOverlaps and remainingRoomInventory in
// lib/accommodation-rules.ts of Open Travel Platform (MIT, Copyright (c) 2026 Eduardo Yauri).
// Periods are inclusive calendar dates. Periods for one room type may not overlap.

export interface InventoryPeriod {
  roomTypeId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, inclusive
  capacity: number;
  reserved: number;
}

export function inventoryPeriodsOverlap(periods: readonly InventoryPeriod[]): boolean {
  const byRoom = new Map<string, InventoryPeriod[]>();
  for (const period of periods) {
    byRoom.set(period.roomTypeId, [...(byRoom.get(period.roomTypeId) ?? []), period]);
  }
  for (const group of byRoom.values()) {
    const sorted = [...group].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
    for (let index = 1; index < sorted.length; index += 1) {
      if (sorted[index].startDate <= sorted[index - 1].endDate) return true;
    }
  }
  return false;
}

export function remainingRooms(period: Pick<InventoryPeriod, 'capacity' | 'reserved'>): number {
  return Math.max(0, period.capacity - period.reserved);
}
