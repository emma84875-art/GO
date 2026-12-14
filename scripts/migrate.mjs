#!/usr/bin/env node
// Applies the forward migrations in supabase/migrations to the database named by the PG* environment variables, once each,
// in filename order. Every applied migration is recorded in public.go_schema_migrations with the SHA-256 of its file.
//
//   node --experimental-strip-types scripts/migrate.mjs            apply the pending migrations
//   node --experimental-strip-types scripts/migrate.mjs --check    list applied and pending migrations; change nothing
//   node --experimental-strip-types scripts/migrate.mjs --baseline record every current file as applied without running it.
//                                  Only for a database whose schema was built from these files by hand; check it first.
//
// Safety: a file whose checksum changed after it was applied stops the run (edits to applied migrations are refused).
// A recorded migration missing from the folder stops the run. Each pending file runs in one transaction (psql -1 with
// ON_ERROR_STOP); its record is written in that same transaction, so a failed file leaves no record. Rollback files
// (supabase/rollbacks) are never run here. Output names the migration and the first database error line only.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'supabase', 'migrations');
const mode = process.argv.includes('--check') ? 'check' : process.argv.includes('--baseline') ? 'baseline' : 'apply';

function fail(message) {
  process.stderr.write(`migrate: ${message}\n`);
  process.exit(1);
}

if (!process.env.PGDATABASE) fail('PGDATABASE must be set explicitly');

function psql(input) {
  try {
    return execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
      input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw Object.assign(new Error('database call failed'), { stderr: String(error.stderr ?? '') });
  }
}

function firstError(error) {
  const line = error.stderr.split('\n').find((text) => text.includes('ERROR:')) ?? '';
  return (line.slice(Math.max(0, line.indexOf('ERROR:'))) || 'no database message').slice(0, 300);
}

const files = readdirSync(DIR).filter((name) => name.endsWith('.sql')).sort();
const local = new Map(files.map((name) => [name, createHash('sha256').update(readFileSync(join(DIR, name))).digest('hex')]));

psql(`create table if not exists public.go_schema_migrations (
  name text primary key,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null default now()
);`);

const applied = new Map(
  psql("select name || ' ' || sha256 from public.go_schema_migrations order by name;")
    .split('\n').filter((line) => line.trim() !== '')
    .map((line) => {
      const [name, sha] = line.trim().split(' ');
      return [name, sha];
    }),
);

for (const [name, sha] of applied) {
  if (!local.has(name)) fail(`${name} is recorded as applied but is missing from supabase/migrations`);
  if (local.get(name) !== sha) fail(`${name} changed after it was applied. Applied migrations are never edited; add a new migration instead.`);
}

const pending = files.filter((name) => !applied.has(name));
if (mode === 'check') {
  process.stdout.write(`${JSON.stringify({ mode, applied: applied.size, pending })}\n`);
  process.exit(0);
}

if (mode === 'baseline') {
  for (const name of pending) psql(`insert into public.go_schema_migrations (name, sha256) values ('${name}', '${local.get(name)}');\n`);
  process.stdout.write(`${JSON.stringify({ mode, recorded: pending.length, total: files.length })}\n`);
  process.exit(0);
}

const done = [];
for (const name of pending) {
  const body = readFileSync(join(DIR, name), 'utf8');
  const record = `insert into public.go_schema_migrations (name, sha256) values ('${name}', '${local.get(name)}');\n`;
  try {
    execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-f', '-'], {
      input: `${body}\n${record}`, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    fail(`${name} was refused and rolled back (${firstError({ stderr: String(error.stderr ?? '') })}). ${done.length} earlier migration(s) in this run were applied.`);
  }
  done.push(name);
}
process.stdout.write(`${JSON.stringify({ mode, applied: done, alreadyApplied: applied.size, total: files.length })}\n`);
