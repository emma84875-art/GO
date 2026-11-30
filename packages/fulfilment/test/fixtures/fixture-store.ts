// TEST FIXTURE ONLY. An in-memory record builder that applies the legal move table. It replaces the Phase 19.2 in-memory
// fulfilment store, which production code no longer uses (Phase 19.3, docs/27). Tests that need a FulfilmentRecord
// without a database use it to build one. Production code never imports this file.

import type { FulfilmentRecord, HistoryEntry } from '../../src/record.ts';
import { canMove, move, type FulfilmentStatus } from '../../src/status.ts';

export class FixtureRecordStore {
  private readonly records = new Map<string, FulfilmentRecord>();
  private readonly history: HistoryEntry[] = [];

  create(record: FulfilmentRecord): void {
    if (this.records.has(record.bookingId)) throw new RangeError('Booking already exists');
    this.records.set(record.bookingId, record);
    this.history.push({ at: '', bookingId: record.bookingId, from: null, to: record.status, event: 'created' });
  }

  get(bookingId: string): FulfilmentRecord | undefined {
    return this.records.get(bookingId);
  }

  // Changes status through the legal move table and appends history. Never mutates in place.
  transition(bookingId: string, to: FulfilmentStatus, event: string, at: string, patch: Partial<FulfilmentRecord> = {}): FulfilmentRecord {
    const current = this.records.get(bookingId);
    if (!current) throw new RangeError('Unknown booking');
    move(current.status, to);
    const next: FulfilmentRecord = { ...current, ...patch, status: to };
    this.records.set(bookingId, next);
    this.history.push({ at, bookingId, from: current.status, to, event });
    return next;
  }

  // Patches fields without changing status.
  patch(bookingId: string, patch: Partial<FulfilmentRecord>): FulfilmentRecord {
    const current = this.records.get(bookingId);
    if (!current) throw new RangeError('Unknown booking');
    const next = { ...current, ...patch };
    this.records.set(bookingId, next);
    return next;
  }

  canMove(from: FulfilmentStatus, to: FulfilmentStatus): boolean {
    return canMove(from, to);
  }

  historyFor(bookingId: string): readonly HistoryEntry[] {
    return this.history.filter((entry) => entry.bookingId === bookingId);
  }
}
