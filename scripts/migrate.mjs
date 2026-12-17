#!/usr/bin/env node
// Applies the forward migrations in supabase/migrations to the database named by the PG* environment variables.
//
//   node --experimental-strip-types scripts/migrate.mjs                      apply every pending migration, in filename order
//   node --experimental-strip-types scripts/migrate.mjs --check              report recorded and pending migrations; change nothing
//   node --experimental-strip-types scripts/migrate.mjs --baseline=A.sql,B.sql
//        record named migrations as already applied, without running them. Only the six migrations verified as applied
//        before this runner existed may be named. Each one's effect must be present in the database, or nothing is recorded.
//
// Transactions: migration files contain no transaction control. Each pending file runs in one transaction (psql -1)
// together with the ledger write that records it, so a failed file leaves no schema change and no record. A baseline
// records all of its names in one transaction.
//
// Ledger: public.go_schema_migrations (name, sha256, applied_at). The checksum is the SHA-256 of the file's bytes.
// A recorded migration whose file changed, or is missing, stops the run. Concurrent runners serialise on an advisory
// lock and skip what the other run recorded. Rollback files (supabase/rollbacks) are never run here. Output names the
// migration and the first database error line only. GO_MIGRATIONS_DIR overrides the folder; the tests use it.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const READ_ARGS = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'];
const WRITE_ARGS = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-f', '-'];

function fail(message) {
  process.stderr.write(`migrate: ${message}\n`);
  process.exit(1);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function runPsql(argv, input) {
  try {
    return execFileSync('psql', argv, {
      input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr = String(error.stderr ?? '');
    throw Object.assign(new Error('database call failed'), { stderr, code: error.code ?? '' });
  }
}

// Every statement in a read goes through a read-only session, so a read cannot change the database even by mistake.
function readOnly(sql) {
  return runPsql(READ_ARGS, `set session characteristics as transaction read only;\n${sql}\n`);
}

function writeInTransaction(sql) {
  return runPsql(WRITE_ARGS, sql);
}

// Keeps the first PostgreSQL or psql error line (ERROR:, FATAL:, or psql's own "error:"). Never prints credentials:
// psql does not echo the password, and only the message text after the label is kept, truncated to 300 characters.
function firstError(error) {
  if (error.code === 'ENOENT') return 'psql is not installed in this image';
  const line = String(error.stderr ?? '').split('\n').find((text) => /(ERROR|FATAL):|psql: error:/.test(text)) ?? '';
  const match = line.match(/(ERROR|FATAL):.*|error:.*/);
  return (match ? match[0] : (error.code ? `process error ${error.code}` : 'no database message')).slice(0, 300);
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

if (!process.env.PGDATABASE) fail('PGDATABASE must be set explicitly');

// ---------------------------------------------------------------- ledger
function ledgerExists() {
  return readOnly(`select to_regclass('public.go_schema_migrations') is not null;`).trim() === 't';
}

function readRecorded() {
  if (!ledgerExists()) return new Map();
  const rows = readOnly(`select name || ' ' || sha256 from public.go_schema_migrations order by name;`)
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

// One migration: lock, create the ledger if needed, refuse if already recorded (skip) or recorded with another
// checksum (refuse), run the file, record it. All in one transaction because the caller runs this with psql -1.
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
try {
  if (mode === 'check') {
    const ledger = ledgerExists();
    const recorded = ledger ? readRecorded() : new Map();
    verifyRecorded(recorded);
    const pending = files.filter((name) => !recorded.has(name));
    process.stdout.write(`${JSON.stringify({ mode, ledger: ledger ? 'present' : 'absent', recorded: [...recorded.keys()], pending })}\n`);
  } else if (mode === 'baseline') {
    const recorded = readRecorded();
    verifyRecorded(recorded);
    const entries = baselineNames.map((name) => ({ name, sha: local.get(name) }));
    const toRecord = entries.filter((entry) => !recorded.has(entry.name)).map((entry) => entry.name);
    const alreadyRecorded = entries.filter((entry) => recorded.has(entry.name)).map((entry) => entry.name);
    if (toRecord.length) {
      try {
        writeInTransaction(baselineSql(entries));
      } catch (error) {
        fail(`baseline refused and rolled back (${firstError(error)}). Nothing was recorded.`);
      }
    }
    process.stdout.write(`${JSON.stringify({ mode, recorded: toRecord, alreadyRecorded })}\n`);
  } else {
    const recorded = readRecorded();
    verifyRecorded(recorded);
    const pending = files.filter((name) => !recorded.has(name));
    const applied = [];
    const skipped = [];
    for (const name of pending) {
      const body = readFileSync(join(DIR, name), 'utf8');
      try {
        writeInTransaction(applySql(name, local.get(name), body));
        applied.push(name);
      } catch (error) {
        if (String(error.stderr ?? '').includes('go-migrate-skip:')) {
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
}
