// The only module that imports the PostgreSQL driver. It creates the pool used by the API and the expiry worker, and the
// single client used by the migration runner. Settings come from pg-config.ts; nothing is read from a committed file.

import pg from 'pg';
import { pgPoolSettings, type PgPoolSettings } from './pg-config.ts';

// Every value is returned as the text PostgreSQL sends. The psql executor printed text, and the callers parse that text
// (for example JSON.parse on a json column, and 't' or 'f' for a boolean). Without these overrides the driver would turn
// integers, booleans, dates and JSON into JavaScript values and change the text the callers receive.
const TEXT_TYPES = [
  16, 17, 18, 19, 20, 21, 23, 25, 26, 114, 142, 199, 700, 701, 790, 1009, 1015, 1021, 1022, 1028, 1000, 1005, 1007, 1016,
  1082, 1114, 1115, 1182, 1184, 1185, 1186, 1231, 1266, 1700, 2951, 2950, 3802, 3807,
];
for (const oid of TEXT_TYPES) {
  pg.types.setTypeParser(oid, (value: string) => value);
}

function settingsToPoolConfig(settings: PgPoolSettings) {
  return {
    host: settings.host,
    port: settings.port,
    database: settings.database,
    user: settings.user,
    password: settings.password,
    ssl: settings.ssl,
    max: settings.max,
    idleTimeoutMillis: settings.idleTimeoutMillis,
    connectionTimeoutMillis: settings.connectionTimeoutMillis,
    // Server-side limit on each statement. A statement that runs longer is cancelled with SQLSTATE 57014.
    statement_timeout: settings.statementTimeoutMillis,
    application_name: settings.applicationName,
  };
}

// The pool for the API process. Clients are created on demand, reused, and dropped when they fail. A failed idle client is
// logged without its details and removed, so the next call opens a new one.
export function createPgPool(env: NodeJS.ProcessEnv = process.env): pg.Pool {
  const pool = new pg.Pool(settingsToPoolConfig(pgPoolSettings(env)));
  pool.on('error', () => {
    process.stderr.write('go-api: a database client failed and was dropped (no details are printed)\n');
  });
  return pool;
}

// A single client for the migration runner. The caller ends it.
export function createPgClient(env: NodeJS.ProcessEnv = process.env): pg.Client {
  return new pg.Client(settingsToPoolConfig(pgPoolSettings(env)));
}
