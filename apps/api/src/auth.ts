// Customer identity. The browser's bearer token is verified here (signature, issuer, audience, expiry), and the role is read
// from the database. A browser-supplied user id is never trusted: every flight operation uses the id from the verified token.

import { authenticateRequest, type AuthFailure, type AuthLookups } from '../../../packages/auth/src/session.ts';
import type { Actor, Role } from '../../../packages/auth/src/actor.ts';
import type { TokenConfig } from '../../../packages/auth/src/token.ts';
import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { litUuid } from './sql.ts';

export type CustomerAuth =
  | { readonly ok: true; readonly userId: string }
  | { readonly ok: false; readonly status: 401 | 403; readonly reason: AuthFailure | 'not_a_customer' };

// Staff roles never use the customer API. A staff token is refused even when valid.
export async function authenticateCustomer(
  bearer: string | undefined,
  tokenConfig: TokenConfig,
  sql: SqlExecutor,
  nowUtc: string,
): Promise<CustomerAuth> {
  const lookups: AuthLookups = {
    roleFor: async (userId) => {
      const out = (await sql(`select role from public.profiles where id = ${litUuid(userId)};`)).trim();
      return out === '' ? null : (out as Role);
    },
    // Customers do not need multi-factor. Staff are refused below, so this answer is never used for a staff decision.
    hasVerifiedMfa: async () => false,
  };
  const outcome = await authenticateRequest(bearer, tokenConfig, { maxStaffSessionSeconds: 3600 }, lookups, nowUtc);
  if (!outcome.ok) {
    return { ok: false, status: 401, reason: outcome.reason };
  }
  const actor: Actor = outcome.actor;
  if (actor.kind !== 'user' || actor.role !== 'customer') {
    return { ok: false, status: 403, reason: 'not_a_customer' };
  }
  return { ok: true, userId: actor.userId };
}
