// Unit tests for the PostgreSQL pool settings. No database and no driver is needed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PgConfigError, pgPoolSettings } from '../src/pg-config.ts';

const CERT = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUTESTONLYNOTREAL\n-----END CERTIFICATE-----\n';
const BASE = {
  PGHOST: 'db.example.test',
  PGPORT: '5432',
  PGDATABASE: 'postgres',
  PGUSER: 'postgres.example',
  PGPASSWORD: 'not-a-real-password',
  PGSSLMODE: 'verify-full',
  GO_PG_CA_CERT: CERT,
};
const env = (extra: Record<string, string | undefined>) => ({ ...BASE, ...extra });

describe('pgPoolSettings', () => {
  test('verify-full with an inline CA produces a verified TLS configuration', () => {
    const settings = pgPoolSettings(env({}));
    assert.equal(settings.ssl.rejectUnauthorized, true);
    assert.equal(settings.ssl.servername, 'db.example.test');
    assert.match(settings.ssl.ca, /BEGIN CERTIFICATE/);
    assert.equal(settings.max, 5);
    assert.equal(settings.applicationName, 'go-api');
  });

  test('the CA can come from a file path (PGSSLROOTCERT) instead of inline text', () => {
    const { GO_PG_CA_CERT: _unused, ...rest } = BASE;
    const settings = pgPoolSettings({ ...rest, PGSSLROOTCERT: '/run/secrets/ca.crt' }, () => CERT);
    assert.match(settings.ssl.ca, /BEGIN CERTIFICATE/);
  });

  test('every mode other than verify-full is refused, so verification cannot be switched off', () => {
    for (const mode of ['require', 'verify-ca', 'prefer', 'disable', '', undefined]) {
      assert.throws(() => pgPoolSettings(env({ PGSSLMODE: mode })), (error: unknown) =>
        error instanceof PgConfigError && /PGSSLMODE must be verify-full/.test(error.message));
    }
  });

  test('a missing CA is refused, and so is setting both CA sources', () => {
    const { GO_PG_CA_CERT: _unused, ...rest } = BASE;
    assert.throws(() => pgPoolSettings(rest), /set exactly one of GO_PG_CA_CERT/);
    assert.throws(() => pgPoolSettings(env({ PGSSLROOTCERT: '/tmp/x.crt' })), /set exactly one of GO_PG_CA_CERT/);
  });

  test('a CA that is not a PEM certificate is refused', () => {
    assert.throws(() => pgPoolSettings(env({ GO_PG_CA_CERT: 'hello' })), /not a PEM certificate/);
  });

  test('required variables are named in the error, never their values', () => {
    for (const name of ['PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) {
      assert.throws(() => pgPoolSettings(env({ [name]: '' })), (error: unknown) =>
        error instanceof PgConfigError && error.message === `${name} must be set`);
    }
  });

  test('numeric limits are bounded and reject non-numbers', () => {
    assert.throws(() => pgPoolSettings(env({ GO_PG_POOL_MAX: '0' })), /GO_PG_POOL_MAX must be between 1 and 20/);
    assert.throws(() => pgPoolSettings(env({ GO_PG_POOL_MAX: '500' })), /GO_PG_POOL_MAX must be between 1 and 20/);
    assert.throws(() => pgPoolSettings(env({ GO_PG_POOL_MAX: 'five' })), /GO_PG_POOL_MAX must be a whole number/);
    assert.equal(pgPoolSettings(env({ GO_PG_POOL_MAX: '8' })).max, 8);
    assert.equal(pgPoolSettings(env({ PGPORT: '6543' })).port, 6543);
    assert.throws(() => pgPoolSettings(env({ PGPORT: '70000' })), /PGPORT must be between 1 and 65535/);
  });

  test('timeouts are applied with explicit defaults', () => {
    const settings = pgPoolSettings(env({}));
    assert.equal(settings.statementTimeoutMillis, 15_000);
    assert.equal(settings.connectionTimeoutMillis, 5_000);
    assert.equal(settings.idleTimeoutMillis, 10_000);
    assert.equal(pgPoolSettings(env({ GO_PG_STATEMENT_TIMEOUT_MS: '250' })).statementTimeoutMillis, 250);
  });
});

describe('CA certificate text from a dashboard', () => {
  test('literal \\n sequences in the PEM become line breaks, and the certificate still parses', () => {
    const literal = CERT.replace(/\n/g, '\\n');
    assert.ok(literal.includes('\\n'));
    const settings = pgPoolSettings(env({ GO_PG_CA_CERT: literal }));
    assert.equal(settings.ssl.ca, CERT.trimEnd());
  });
});
