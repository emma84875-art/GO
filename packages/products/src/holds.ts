// Application holds: a 15-minute reservation of GO's own offer record. The database sets created_at and expires_at from
// its clock (supabase/migrations/20261215000000_application_holds.sql). This module mirrors that rule so the application
// can show a time and refuse an obviously expired hold early. It is never the authority: the database decides.

export const HOLD_TTL_MINUTES = 15;

export type HoldStatus = 'active' | 'expired' | 'released' | 'converted';

export const HOLD_STATUSES: readonly HoldStatus[] = ['active', 'expired', 'released', 'converted'];

const TTL_MS = HOLD_TTL_MINUTES * 60_000;

function parseUtc(value: string, label: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new RangeError(`${label} must be a valid ISO timestamp`);
  return ms;
}

// The expiry the database will record for a hold created at createdAtUtc.
export function holdExpiresAtUtc(createdAtUtc: string): string {
  return new Date(parseUtc(createdAtUtc, 'createdAtUtc') + TTL_MS).toISOString();
}

export type HoldConversionRefusal = 'closed' | 'expired';

// Whether an active hold may be converted into a booking at nowUtc. An expired hold is refused even while its row still
// says active, because the expiry worker may not have run yet.
export function checkHoldConversion(
  hold: { status: HoldStatus; expiresAtUtc: string },
  nowUtc: string,
): { ok: true } | { ok: false; reason: HoldConversionRefusal } {
  if (hold.status !== 'active') return { ok: false, reason: 'closed' };
  if (parseUtc(hold.expiresAtUtc, 'expiresAtUtc') <= parseUtc(nowUtc, 'nowUtc')) return { ok: false, reason: 'expired' };
  return { ok: true };
}
