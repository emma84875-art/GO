// Development sign-in for the customer journey. Only exists when GO_DEV_JOURNEY=true, which the configuration refuses in
// production. It issues a short-lived token for one fictional customer in the development database. The customer is not a
// real person, the token cannot be issued in production, and the account has no staff role.

import { createHmac } from 'node:crypto';

import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

export const DEV_CUSTOMER_ID = '00000000-0000-4000-8000-00000000d3e1';
export const DEV_CUSTOMER_EMAIL = 'dev.customer@example.test';
export const DEV_SESSION_SECONDS = 3600;

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

// Signs an HS256 token with the same claims the production verifier requires: issuer, audience, role, subject, times.
export function signDevToken(secret: string, issuer: string, nowSec: number): { token: string; expiresAtSec: number } {
  const expiresAtSec = nowSec + DEV_SESSION_SECONDS;
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    sub: DEV_CUSTOMER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    iss: issuer,
    iat: nowSec,
    exp: expiresAtSec,
    aal: 'aal1',
    email: DEV_CUSTOMER_EMAIL,
  }));
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return { token: `${header}.${payload}.${signature}`, expiresAtSec };
}

// Creates the development customer in the development database if it is missing. Idempotent.
export async function ensureDevCustomer(sql: SqlExecutor): Promise<void> {
  await sql(
    `insert into auth.users (id) values ('${DEV_CUSTOMER_ID}') on conflict (id) do nothing;` +
      `insert into public.profiles (id, role, full_name) values ('${DEV_CUSTOMER_ID}', 'customer', 'Development customer') ` +
      `on conflict (id) do nothing;`,
  );
}
