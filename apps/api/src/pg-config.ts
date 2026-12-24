// Connection settings for the PostgreSQL pool, read from the standard PG* variables and GO_PG_* limits. Pure: it reads no
// driver and opens no connection, so it can be unit tested. Errors name the variable, never its value.
//
// TLS is always verified. The only accepted mode is verify-full: the server certificate must chain to the supplied CA
// and the host name must match. There is no switch to skip verification.

import { readFileSync } from 'node:fs';

export class PgConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PgConfigError';
  }
}

export interface PgPoolSettings {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly ssl: { readonly ca: string; readonly rejectUnauthorized: true; readonly servername: string };
  readonly max: number;
  readonly idleTimeoutMillis: number;
  readonly connectionTimeoutMillis: number;
  readonly statementTimeoutMillis: number;
  readonly applicationName: string;
}

type Env = Record<string, string | undefined>;

// A PEM certificate block, the only form accepted for the CA. Anything else is refused.
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;

function required(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') throw new PgConfigError(`${name} must be set`);
  return value;
}

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new PgConfigError(`${name} must be a whole number`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new PgConfigError(`${name} must be between ${min} and ${max}`);
  return value;
}

// The CA comes from GO_PG_CA_CERT (the PEM text, which a Render dashboard can hold) or from PGSSLROOTCERT (a file path,
// the libpq name). Exactly one must be set. Both are public CA certificates, not secrets, but neither is committed.
function caFrom(env: Env, readFile: (path: string) => string): string {
  const inline = env.GO_PG_CA_CERT;
  const path = env.PGSSLROOTCERT;
  if ((inline ? 1 : 0) + (path ? 1 : 0) !== 1) {
    throw new PgConfigError('set exactly one of GO_PG_CA_CERT (PEM text) or PGSSLROOTCERT (file path) for verified TLS');
  }
  // A dashboard can store the PEM with literal \n sequences instead of line breaks. A PEM body has no backslashes, so they
  // are turned back into line breaks before parsing. Without this the certificate would be corrupt and fail at connection.
  const pem = (inline ?? readFile(path as string)).replace(/\\n/g, '\n');
  const match = PEM_CERTIFICATE.exec(pem);
  if (!match) throw new PgConfigError('the CA certificate is not a PEM certificate');
  return match[0];
}

export function pgPoolSettings(env: Env, readFile: (path: string) => string = (path) => readFileSync(path, 'utf8')): PgPoolSettings {
  const sslmode = env.PGSSLMODE ?? '';
  if (sslmode !== 'verify-full') {
    throw new PgConfigError('PGSSLMODE must be verify-full (certificate and host name are always verified)');
  }
  const host = required(env, 'PGHOST');
  return {
    host,
    port: integer(env, 'PGPORT', 5432, 1, 65535),
    database: required(env, 'PGDATABASE'),
    user: required(env, 'PGUSER'),
    password: required(env, 'PGPASSWORD'),
    ssl: { ca: caFrom(env, readFile), rejectUnauthorized: true, servername: host },
    // A small pool: the Supabase session pooler limits concurrent clients per project, and the free Render plan is small.
    max: integer(env, 'GO_PG_POOL_MAX', 5, 1, 20),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: integer(env, 'GO_PG_CONNECT_TIMEOUT_MS', 5_000, 500, 60_000),
    statementTimeoutMillis: integer(env, 'GO_PG_STATEMENT_TIMEOUT_MS', 15_000, 100, 300_000),
    applicationName: 'go-api',
  };
}
