// Tests for scripts/migrate.mjs against disposable local PostgreSQL databases. Run by scripts/test-db.sh.
// Every database has a name containing "test", and each test creates and drops its own databases.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');
const RUNNER = join(ROOT, 'scripts', 'migrate.mjs');
const SHIM = join(ROOT, 'supabase', 'tests', '00_supabase_shim.sql');
const PREFIX = process.env.MIGRATE_TEST_PREFIX ?? 'booking_migrate';
const ALL = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
const SIX = [
  '20261112000000_initial_schema.sql',
  '20261119000000_phase14_security.sql',
  '20261119120000_function_hardening.sql',
  '20261122000000_auth_roles_and_mfa.sql',
  '20261122130000_trigger_privileges.sql',
  '20261122150000_super_admin_mfa_reset.sql',
];
const PSQL_BASE = ['-X', '-q', '-v', 'ON_ERROR_STOP=1'];
const NODE_ARGS = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];
let scratch;

// The catalogue of the public schema: relations, columns, functions with their bodies and ACLs, triggers, constraints,
// indexes and policies. The ledger itself is excluded, so the fingerprint compares only the application schema.
const FINGERPRINT_SQL = `select md5(string_agg(x, '|' order by x)) from (
  select 'rel:' || c.relname || ':' || c.relkind::text || ':' || coalesce(c.relacl::text, '') as x
    from pg_class c where c.relnamespace = 'public'::regnamespace
  union all select 'col:' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '')
    from information_schema.columns where table_schema = 'public'
  union all select 'fn:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || coalesce(p.proacl::text, '') || ':' || md5(p.prosrc)
    from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'trg:' || c.relname || '.' || t.tgname
    from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all select 'con:' || conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid)
    from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'idx:' || indexname || ':' || indexdef from pg_indexes where schemaname = 'public'
  union all select 'pol:' || tablename || '.' || policyname from pg_policies where schemaname = 'public'
) s where x not like '%go_schema_migrations%';`;

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function psqlInto(db, input, { oneTransaction = false } = {}) {
  return execFileSync('psql', [...PSQL_BASE, ...(oneTransaction ? ['-1'] : []), '-d', db, '-f', '-'], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function scalar(db, sql) {
  return execFileSync('psql', [...PSQL_BASE, '-A', '-t', '-d', db, '-f', '-'], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function createDb(db) {
  psqlInto('postgres', `DROP DATABASE IF EXISTS ${db};\nCREATE DATABASE ${db};\n`);
  psqlInto(db, readFileSync(SHIM, 'utf8'));
  return db;
}

function dropDb(db) {
  psqlInto('postgres', `DROP DATABASE IF EXISTS ${db};\n`);
}

// Applies migrations by hand the way the first six were applied to go-dev-free: each file in its own transaction, no ledger.
function applyByHand(db, names, dir = MIGRATIONS) {
  for (const name of names) psqlInto(db, readFileSync(join(dir, name), 'utf8'), { oneTransaction: true });
}

function fingerprint(db) {
  return scalar(db, FINGERPRINT_SQL);
}

function ledgerPresent(db) {
  return scalar(db, `select to_regclass('public.go_schema_migrations') is not null;`) === 't';
}

function ledgerRows(db) {
  if (!ledgerPresent(db)) return [];
  const text = scalar(db, `select name || ' ' || sha256 from public.go_schema_migrations order by name;`);
  return text === '' ? [] : text.split('\n');
}

function runner(db, args = [], dir) {
  const env = { ...process.env, PGDATABASE: db };
  delete env.GO_MIGRATIONS_DIR;
  if (dir) env.GO_MIGRATIONS_DIR = dir;
  const result = spawnSync(process.execPath, [...NODE_ARGS, RUNNER, ...args], { env, encoding: 'utf8' });
  return { status: result.status, out: result.stdout, err: result.stderr, json: parseJson(result.stdout) };
}

function runnerAsync(db, args = [], dir) {
  const env = { ...process.env, PGDATABASE: db };
  delete env.GO_MIGRATIONS_DIR;
  if (dir) env.GO_MIGRATIONS_DIR = dir;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...NODE_ARGS, RUNNER, ...args], { env });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', (status) => resolve({ status, out, err, json: parseJson(out) }));
  });
}

function parseJson(text) {
  try {
    return JSON.parse(String(text).trim());
  } catch {
    return null;
  }
}

function copyMigrations(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of ALL) copyFileSync(join(MIGRATIONS, name), join(dir, name));
  return dir;
}

before(() => {
  scratch = mkdtempSync(join(ROOT, '.migrate-test-'));
});

after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

// ---------------------------------------------------------------- --check

test('--check changes nothing when the ledger is absent', () => {
  const db = createDb(`${PREFIX}_check_absent_test`);
  try {
    const empty = fingerprint(db);
    const checked = runner(db, ['--check']);
    assert.equal(checked.status, 0, checked.err);
    assert.equal(checked.json.ledger, 'absent');
    assert.deepEqual(checked.json.recorded, []);
    assert.deepEqual(checked.json.pending, ALL);
    assert.equal(ledgerPresent(db), false, '--check must not create the ledger');
    assert.equal(fingerprint(db), empty);

    applyByHand(db, SIX);
    const withSix = fingerprint(db);
    const checkedSix = runner(db, ['--check']);
    assert.equal(checkedSix.status, 0, checkedSix.err);
    assert.equal(checkedSix.json.ledger, 'absent');
    assert.equal(ledgerPresent(db), false);
    assert.equal(fingerprint(db), withSix);
  } finally {
    dropDb(db);
  }
});

test('--check changes nothing when the ledger is present', () => {
  const db = createDb(`${PREFIX}_check_present_test`);
  try {
    assert.equal(runner(db).status, 0);
    const before = { fp: fingerprint(db), rows: ledgerRows(db) };
    const checked = runner(db, ['--check']);
    assert.equal(checked.status, 0, checked.err);
    assert.equal(checked.json.ledger, 'present');
    assert.deepEqual(checked.json.pending, []);
    assert.deepEqual(ledgerRows(db), before.rows);
    assert.equal(fingerprint(db), before.fp);
  } finally {
    dropDb(db);
  }
});

// ---------------------------------------------------------------- --baseline

test('an explicit baseline of the six named migrations records exactly those six', () => {
  const db = createDb(`${PREFIX}_baseline_six_test`);
  try {
    applyByHand(db, SIX);
    const schemaBefore = fingerprint(db);
    const baselined = runner(db, [`--baseline=${SIX.join(',')}`]);
    assert.equal(baselined.status, 0, baselined.err);
    assert.deepEqual(baselined.json.recorded, SIX);
    const rows = ledgerRows(db);
    assert.deepEqual(rows.map((row) => row.split(' ')[0]), SIX);
    for (const name of SIX) {
      const row = rows.find((line) => line.startsWith(`${name} `));
      assert.equal(row.split(' ')[1], sha256(join(MIGRATIONS, name)), `checksum of ${name}`);
    }
    assert.equal(fingerprint(db), schemaBefore, 'a baseline changes no schema');
  } finally {
    dropDb(db);
  }
});

test('a baseline of one name records only that name', () => {
  const db = createDb(`${PREFIX}_baseline_one_test`);
  try {
    applyByHand(db, SIX);
    const baselined = runner(db, [`--baseline=${SIX[0]}`]);
    assert.equal(baselined.status, 0, baselined.err);
    assert.deepEqual(ledgerRows(db).map((row) => row.split(' ')[0]), [SIX[0]]);
  } finally {
    dropDb(db);
  }
});

test('baseline rejects unknown, duplicate and out-of-set names and changes nothing', () => {
  const db = createDb(`${PREFIX}_baseline_reject_test`);
  try {
    applyByHand(db, SIX);
    const schema = fingerprint(db);
    const refused = [
      [['--baseline=20261126000000_booking_lifecycle.sql'], 'a migration outside the verified six'],
      [['--baseline=not_a_migration.sql'], 'an unknown name'],
      [[`--baseline=${SIX[0]},${SIX[0]}`], 'a duplicate name'],
      [[`--baseline=${SIX[0]},`], 'an empty name'],
      [['--baseline='], 'no names'],
      [['--baseline'], 'a bare flag'],
      [['--check', `--baseline=${SIX[0]}`], 'a baseline combined with --check'],
      [[`--baseline=${SIX[0]}`, `--baseline=${SIX[1]}`], 'a baseline given twice'],
      [['--force'], 'an unknown option'],
    ];
    for (const [args, reason] of refused) {
      const result = runner(db, args);
      assert.equal(result.status, 1, `${reason} must be refused`);
      assert.equal(ledgerPresent(db), false, `${reason} must record nothing`);
      assert.equal(fingerprint(db), schema, `${reason} must change nothing`);
    }
  } finally {
    dropDb(db);
  }
});

test('a baseline is refused on an empty database and records nothing', () => {
  const db = createDb(`${PREFIX}_baseline_empty_test`);
  try {
    const empty = fingerprint(db);
    const result = runner(db, [`--baseline=${SIX.join(',')}`]);
    assert.equal(result.status, 1);
    assert.match(result.err, /go-migrate-evidence|not present/);
    assert.equal(ledgerPresent(db), false);
    assert.equal(fingerprint(db), empty);
  } finally {
    dropDb(db);
  }
});

test('a baseline is refused when a later migration object exists', () => {
  const db = createDb(`${PREFIX}_baseline_later_test`);
  try {
    applyByHand(db, ALL);
    const result = runner(db, [`--baseline=${SIX.join(',')}`]);
    assert.equal(result.status, 1);
    assert.match(result.err, /not at the first six migrations/);
    assert.equal(ledgerPresent(db), false);
  } finally {
    dropDb(db);
  }
});

test('a baseline is all or nothing: one missing effect refuses every name', () => {
  const db = createDb(`${PREFIX}_baseline_partial_test`);
  try {
    applyByHand(db, SIX);
    psqlInto(db, 'drop table public.staff_mfa_resets cascade;\n');
    const result = runner(db, [`--baseline=${SIX.join(',')}`]);
    assert.equal(result.status, 1);
    assert.match(result.err, /super_admin_mfa_reset/);
    assert.equal(ledgerPresent(db), false, 'no name may be recorded when another fails its evidence');
  } finally {
    dropDb(db);
  }
});

// ---------------------------------------------------------------- apply

test('a clean database takes all migrations in order, records checksums, and a second run skips them', () => {
  const db = createDb(`${PREFIX}_clean_test`);
  try {
    const first = runner(db);
    assert.equal(first.status, 0, first.err);
    assert.deepEqual(first.json.applied, ALL);
    assert.deepEqual(first.json.skipped, []);
    const rows = ledgerRows(db);
    assert.deepEqual(rows.map((row) => row.split(' ')[0]), ALL);
    for (const name of ALL) {
      const row = rows.find((line) => line.startsWith(`${name} `));
      assert.equal(row.split(' ')[1], sha256(join(MIGRATIONS, name)), `checksum of ${name}`);
    }
    const again = runner(db);
    assert.equal(again.status, 0, again.err);
    assert.deepEqual(again.json.applied, []);
    assert.deepEqual(again.json.skipped, []);
    assert.equal(ledgerRows(db).length, ALL.length);
  } finally {
    dropDb(db);
  }
});

test('a failed migration leaves neither a schema change nor a ledger record, and a fixed file then applies', () => {
  // A folder holding only the six, so the probe files below are the only candidates after them.
  const dir = join(scratch, 'failure');
  mkdirSync(dir, { recursive: true });
  for (const name of SIX) copyFileSync(join(MIGRATIONS, name), join(dir, name));
  const db = createDb(`${PREFIX}_failure_test`);
  try {
    // Apply the six first, through the runner, so the failure is the only thing that can change the database.
    assert.equal(runner(db, [], dir).status, 0);
    const beforeFailure = fingerprint(db);
    const rowsBefore = ledgerRows(db);

    const probe = '20261122160000_broken_probe.sql';
    writeFileSync(join(dir, probe), 'create table public.broken_probe (id integer);\ninsert into public.broken_probe values (1);\nselect 1 / 0;\n');
    writeFileSync(join(dir, '20261122170000_never_runs.sql'), 'create table public.never_runs (id integer);\n');

    const failed = runner(db, [], dir);
    assert.equal(failed.status, 1);
    assert.match(failed.err, new RegExp(`${probe} was refused and rolled back`));
    assert.equal(scalar(db, `select to_regclass('public.broken_probe') is not null;`), 'f', 'partial table must not survive');
    assert.equal(scalar(db, `select to_regclass('public.never_runs') is not null;`), 'f');
    assert.equal(fingerprint(db), beforeFailure, 'a failed file leaves the schema exactly as it was');
    assert.deepEqual(ledgerRows(db), rowsBefore, 'a failed file leaves no record');

    writeFileSync(join(dir, probe), 'create table public.broken_probe (id integer);\ninsert into public.broken_probe values (1);\n');
    const fixed = runner(db, [], dir);
    assert.equal(fixed.status, 0, fixed.err);
    assert.deepEqual(fixed.json.applied, [probe, '20261122170000_never_runs.sql']);
    const recorded = ledgerRows(db).find((line) => line.startsWith(`${probe} `));
    assert.equal(recorded.split(' ')[1], sha256(join(dir, probe)), 'the record carries the checksum of the file that ran');
  } finally {
    dropDb(db);
  }
});

test('a changed or missing applied migration is refused and nothing is changed', () => {
  const dir = copyMigrations(join(scratch, 'tamper'));
  const db = createDb(`${PREFIX}_tamper_test`);
  try {
    assert.equal(runner(db, [], dir).status, 0);
    const before = { fp: fingerprint(db), rows: ledgerRows(db) };

    appendFileSync(join(dir, SIX[0]), '\n-- edited after it was applied\n');
    const changed = runner(db, [], dir);
    assert.equal(changed.status, 1);
    assert.match(changed.err, /changed after it was applied/);
    assert.equal(runner(db, ['--check'], dir).status, 1, '--check refuses the edit too');
    assert.equal(fingerprint(db), before.fp);
    assert.deepEqual(ledgerRows(db), before.rows);

    copyFileSync(join(MIGRATIONS, SIX[0]), join(dir, SIX[0]));
    rmSync(join(dir, SIX[1]));
    const missing = runner(db, [], dir);
    assert.equal(missing.status, 1);
    assert.match(missing.err, /missing from/);
    assert.equal(fingerprint(db), before.fp);
  } finally {
    dropDb(db);
  }
});

test('two runners at once apply each migration exactly once', async () => {
  const db = createDb(`${PREFIX}_concurrent_test`);
  try {
    const [a, b] = await Promise.all([runnerAsync(db), runnerAsync(db)]);
    assert.equal(a.status, 0, a.err);
    assert.equal(b.status, 0, b.err);
    const appliedBy = [...a.json.applied, ...b.json.applied];
    assert.deepEqual([...appliedBy].sort(), ALL, 'every migration is applied by exactly one runner');
    assert.equal(new Set(appliedBy).size, ALL.length);
    assert.equal(ledgerRows(db).length, ALL.length);
  } finally {
    dropDb(db);
  }
});

// ---------------------------------------------------------------- reconciliation rehearsal

test('a database built from the six by hand reconciles, then receives the other fourteen', () => {
  const reconciled = createDb(`${PREFIX}_reconcile_test`);
  const clean = createDb(`${PREFIX}_reconcile_clean_test`);
  try {
    applyByHand(reconciled, SIX);
    const baselined = runner(reconciled, [`--baseline=${SIX.join(',')}`]);
    assert.equal(baselined.status, 0, baselined.err);
    const applied = runner(reconciled);
    assert.equal(applied.status, 0, applied.err);
    assert.deepEqual(applied.json.applied, ALL.slice(SIX.length), 'exactly the fourteen remaining migrations apply');
    assert.deepEqual(applied.json.skipped, []);
    assert.equal(ledgerRows(reconciled).length, ALL.length);
    assert.equal(runner(reconciled).json.applied.length, 0);

    assert.equal(runner(clean).status, 0);
    assert.equal(fingerprint(reconciled), fingerprint(clean), 'the reconciled schema equals a clean build');
    const counts = (db) => scalar(db, `select (select count(*) from public.currency_codes) || ',' || (select count(*) from public.car_locations)
      || ',' || (select count(*) from public.hotel_room_inventory) || ',' || (select count(*) from public.bookings);`);
    assert.equal(counts(reconciled), counts(clean));
  } finally {
    dropDb(reconciled);
    dropDb(clean);
  }
});
