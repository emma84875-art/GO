#!/usr/bin/env node
// Applies the forward migrations in supabase/migrations to the database named by the PG* environment variables.
//
//   node --experimental-strip-types scripts/migrate.mjs                      apply every pending migration, in filename order
//   node --experimental-strip-types scripts/migrate.mjs --check              report recorded and pending migrations; change nothing
//   node --experimental-strip-types scripts/migrate.mjs --baseline=A.sql,B.sql
//        record named migrations as already applied, without running them. Only the six migrations verified as applied
//        before this runner existed may be named. Each one's effect must be present in the database, or nothing is recorded.
//
// Connection: the pooled driver's single-client settings from apps/api/src/pg-config.ts. TLS is verified (PGSSLMODE must be
// verify-full, with the CA in GO_PG_CA_CERT or PGSSLROOTCERT). No psql process is started.
//
// Transactions: migration files contain no transaction control. Each pending file runs in one transaction together with
// the ledger write that records it, so a failed file leaves no schema change and no record. A baseline records all of its
// names in one transaction. Reads run in a read-only transaction.
//
// Ledger: public.go_schema_migrations (name, sha256, applied_at). The checksum is the SHA-256 of the file's bytes.
// A recorded migration whose file changed, or is missing, stops the run. Concurrent runners serialise on an advisory
// lock and skip what the other run recorded. Rollback files (supabase/rollbacks) are never run here. Output names the
// migration and the first database message line only. GO_MIGRATIONS_DIR overrides the folder; the tests use it.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPgClient } from '../apps/api/src/pg-runtime.ts';
import { textResultsOf } from '../apps/api/src/pg-executor.ts';
import { formatResults } from '../packages/operations/src/sql-result-format.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = process.env.GO_MIGRATIONS_DIR ? resolve(process.env.GO_MIGRATIONS_DIR) : join(ROOT, 'supabase', 'migrations');
const NAME_PATTERN = /^\d{14}_[a-z0-9_]+\.sql$/;

// The six migrations confirmed as already applied to go-dev-free before this runner was used there (see docs/33).
const VERIFIED_SIX = [
  '20261112000000_initial_schema.sql',
  '20261119000000_phase14_security.sql',
  '20261119120000_function_hardening.sql',
  '20261122000000_auth_roles_and_mfa.sql',
  '20261122130000_trigger_privileges.sql',
  '20261122150000_super_admin_mfa_reset.sql',
];

// For each verified migration, a predicate that is true only when its effect is present. Baseline evaluates them inside
// its transaction; any false predicate refuses the whole baseline.
const EVIDENCE = {
  '20261112000000_initial_schema.sql': `to_regclass('public.bookings') is not null and to_regclass('public.audit_log') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'reservation_status')`,
  '20261119000000_phase14_security.sql': `to_regclass('public.payment_webhook_events') is not null
    and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'processed_event_ids')`,
  '20261119120000_function_hardening.sql': `not has_function_privilege('anon', 'public.current_app_role()', 'EXECUTE')`,
  '20261122000000_auth_roles_and_mfa.sql': `exists (select 1 from pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_check'
    and pg_get_constraintdef(oid) like '%operations%' and pg_get_constraintdef(oid) not like '%finance%')`,
  '20261122130000_trigger_privileges.sql': `not has_function_privilege('authenticated', 'public.require_verified_mfa_for_staff()', 'EXECUTE')`,
  '20261122150000_super_admin_mfa_reset.sql': `to_regclass('public.super_administrators') is not null and to_regclass('public.staff_mfa_resets') is not null`,
};

// Objects that only later migrations create. A baseline of the first six is refused if any of them exists.
const LATER_OBJECTS = ['currency_codes', 'operation_ledger', 'booking_status_history', 'application_holds', 'idempotency_records', 'airports'];

const LEDGER = `select pg_advisory_xact_lock(hashtext('go.schema_migrations'));
create table if not exists public.go_schema_migrations (
  name text primary key,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null default now()
);`;

function fail(message) {
  process.stderr.write(`migrate: ${message}\n`);
  process.exit(1);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// The first line of a database message, truncated. node-postgres messages carry no password; they can name a role or a
// host. The statement text is never included.
function firstError(error) {
  const line = String(error?.message ?? '').split('\n')[0];
  return (line || (error?.code ? `error ${error.code}` : 'no database message')).slice(0, 300);
}

// Every read runs in a read-only transaction, so a read cannot change the database even by mistake.
async function readOnly(client, sql) {
  await client.query('begin read only');
  try {
    const response = await client.query({ text: sql, rowMode: 'array' });
    await client.query('commit');
    return formatResults(textResultsOf(response));
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
}

// One transaction. A failure in any statement rolls the whole text back and is rethrown with its message.
async function writeInTransaction(client, sql) {
  await client.query('begin');
  try {
    await client.query(sql);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------- arguments
const args = process.argv.slice(2);
const baselineArgs = args.filter((arg) => arg.startsWith('--baseline'));
for (const arg of args) {
  if (arg !== '--check' && !arg.startsWith('--baseline')) fail(`unknown option ${arg}`);
}
if (baselineArgs.length > 1) fail('--baseline may be given once');
if (args.includes('--check') && baselineArgs.length) fail('--check and --baseline cannot be combined');
let baselineNames = null;
if (baselineArgs.length) {
  if (!baselineArgs[0].startsWith('--baseline=')) fail('--baseline needs names: --baseline=<name>[,<name>...]');
  baselineNames = baselineArgs[0].slice('--baseline='.length).split(',');
}
const mode = args.includes('--check') ? 'check' : baselineNames ? 'baseline' : 'apply';

// ---------------------------------------------------------------- local files
const files = readdirSync(DIR).filter((name) => name.endsWith('.sql')).sort();
for (const name of files) {
  if (!NAME_PATTERN.test(name)) fail(`${name} is not named <14-digit timestamp>_<lowercase words>.sql`);
}
const local = new Map(files.map((name) => [name, sha256(readFileSync(join(DIR, name)))]));

if (baselineNames) {
  const seen = new Set();
  for (const name of baselineNames) {
    if (name === '') fail('--baseline has an empty name');
    if (seen.has(name)) fail(`--baseline names ${name} more than once`);
    seen.add(name);
    if (!VERIFIED_SIX.includes(name)) {
      fail(`${name} is not one of the six migrations verified as already applied; only those can be baselined`);
    }
    if (!local.has(name)) fail(`${name} is not in ${DIR}`);
  }
}

// ---------------------------------------------------------------- SQL built per migration
// The ledger check. Migration names and checksums come from files in this repository and are validated above.
async function ledgerExists(client) {
  return (await readOnly(client, `select to_regclass('public.go_schema_migrations') is not null;`)).trim() === 't';
}

async function readRecorded(client) {
  if (!(await ledgerExists(client))) return new Map();
  const rows = (await readOnly(client, `select name || ' ' || sha256 from public.go_schema_migrations order by name;`))
    .split('\n').filter((line) => line.trim() !== '');
  return new Map(rows.map((line) => line.trim().split(' ')));
}

// A recorded migration must still exist and must still have the checksum it was applied with.
function verifyRecorded(recorded) {
  for (const [name, sha] of recorded) {
    if (!local.has(name)) fail(`${name} is recorded as applied but is missing from ${DIR}`);
    if (local.get(name) !== sha) {
      fail(`${name} changed after it was applied. Applied migrations are never edited; add a new migration instead.`);
    }
  }
}

// One migration: lock, create the ledger if needed, skip if recorded with the same checksum, refuse if recorded with
// another, run the file, record it. Run inside one transaction by writeInTransaction.
function applySql(name, sha, body) {
  return [
    LEDGER,
    `do $$ declare recorded text; begin
  select sha256 into recorded from public.go_schema_migrations where name = '${name}';
  if recorded is not null then
    if recorded = '${sha}' then raise exception 'go-migrate-skip: ${name} is already recorded'; end if;
    raise exception 'go-migrate-checksum: ${name} changed after it was applied';
  end if;
end $$;`,
    body,
    `\ninsert into public.go_schema_migrations (name, sha256) values ('${name}', '${sha}');\n`,
  ].join('\n');
}

// The baseline: lock, create the ledger, prove the later objects are absent, prove each named migration's effect is
// present, then record each name (or confirm it is already recorded with the same checksum). One transaction.
function baselineSql(entries) {
  const later = LATER_OBJECTS.map((object) => `  if to_regclass('public.${object}') is not null then
    raise exception 'go-migrate-evidence: ${object} exists, so the database is not at the first six migrations';
  end if;`).join('\n');
  const parts = [LEDGER, `do $$ begin\n${later}\nend $$;`];
  for (const { name, sha } of entries) {
    parts.push(`do $$ begin
  if not (${EVIDENCE[name]}) then
    raise exception 'go-migrate-evidence: the effect of ${name} is not present in this database';
  end if;
end $$;`);
    parts.push(`do $$ declare recorded text; begin
  select sha256 into recorded from public.go_schema_migrations where name = '${name}';
  if recorded is null then
    insert into public.go_schema_migrations (name, sha256) values ('${name}', '${sha}');
  elsif recorded <> '${sha}' then
    raise exception 'go-migrate-checksum: ${name} changed after it was applied';
  end if;
end $$;`);
  }
  return parts.join('\n');
}

// ---------------------------------------------------------------- modes
async function run() {
  if (!process.env.PGDATABASE) fail('PGDATABASE must be set explicitly');

  let client;
  try {
    client = createPgClient(process.env);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'configuration could not be read');
  }
  client.on('error', () => undefined);
  try {
    await client.connect();
  } catch (error) {
    fail(`database call failed (${firstError(error)})`);
  }

  try {
    if (mode === 'check') {
      const ledger = await ledgerExists(client);
      const recorded = ledger ? await readRecorded(client) : new Map();
      verifyRecorded(recorded);
      const pending = files.filter((name) => !recorded.has(name));
      process.stdout.write(`${JSON.stringify({ mode, ledger: ledger ? 'present' : 'absent', recorded: [...recorded.keys()], pending })}\n`);
    } else if (mode === 'baseline') {
      const recorded = await readRecorded(client);
      verifyRecorded(recorded);
      const entries = baselineNames.map((name) => ({ name, sha: local.get(name) }));
      const toRecord = entries.filter((entry) => !recorded.has(entry.name)).map((entry) => entry.name);
      const alreadyRecorded = entries.filter((entry) => recorded.has(entry.name)).map((entry) => entry.name);
      if (toRecord.length) {
        try {
          await writeInTransaction(client, baselineSql(entries));
        } catch (error) {
          fail(`baseline refused and rolled back (${firstError(error)}). Nothing was recorded.`);
        }
      }
      process.stdout.write(`${JSON.stringify({ mode, recorded: toRecord, alreadyRecorded })}\n`);
    } else {
      const recorded = await readRecorded(client);
      verifyRecorded(recorded);
      const pending = files.filter((name) => !recorded.has(name));
      const applied = [];
      const skipped = [];
      for (const name of pending) {
        const body = readFileSync(join(DIR, name), 'utf8');
        try {
          await writeInTransaction(client, applySql(name, local.get(name), body));
          applied.push(name);
        } catch (error) {
          if (String(error?.message ?? '').includes('go-migrate-skip:')) {
            skipped.push(name);
            continue;
          }
          fail(`${name} was refused and rolled back (${firstError(error)}). ${applied.length} earlier migration(s) in this run were applied.`);
        }
      }
      process.stdout.write(`${JSON.stringify({ mode, applied, skipped, alreadyApplied: recorded.size, total: files.length })}\n`);
    }
  } catch (error) {
    fail(`database call failed (${firstError(error)})`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

await run();
