// The fulfilment record, as the rest of the application reads it (Phase 19.3, docs/27). It is a VIEW, built for one call
// from the database (booking status, offer, coverage, live payment) and from the request's own data (passengers). It is
// never stored. In particular:
//   - documents (ticket numbers) appear only when the supplier was read in that same call. They are never written to
//     the database, and ticket numbers stay out of PostgreSQL until the Phase 14 encryption and key management exist.
//   - passengers come from the caller of each request and are not stored (docs/26, section 9).
//   - blockedReason is the reason a request was refused in that call. It is not a booking state.
// The shape is unchanged from Phase 19.2, so the notification, portal and support modules read it as before.

import type { HoldPassenger, Offer, TicketDocument } from '../../flights/src/supplier.ts';
import type { FulfilmentStatus } from './status.ts';

export interface FulfilmentRecord {
  readonly bookingId: string;
  readonly status: FulfilmentStatus;
  readonly intentId: string; // the live payment's id, or '' when there is none
  readonly offer: Offer;
  readonly passengers: readonly HoldPassenger[];
  readonly totalMinor: number;
  readonly currency: string;
  readonly holdExpiresAtUtc: string;
  readonly orderId: string | null;
  readonly bookingReference: string | null;
  readonly documents: readonly TicketDocument[];
  readonly lockedReason: string | null; // set while the booking is locked for reconciliation: the recorded status reason
  readonly blockedReason: string | null; // why a request was refused in this call
}

export interface HistoryEntry {
  readonly at: string;
  readonly bookingId: string;
  readonly from: FulfilmentStatus | null;
  readonly to: FulfilmentStatus | null;
  readonly event: string;
}
