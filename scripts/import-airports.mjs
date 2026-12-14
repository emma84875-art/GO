#!/usr/bin/env node
// Imports an OurAirports airports.csv into the airport catalogue.
//
// Usage:
//   node --experimental-strip-types scripts/import-airports.mjs --csv <path> [--zone-tab <path>] [--dry-run] [--accept-other-file]
//
// Steps: read the file once, check its SHA-256 against the pinned production checksum (refuse a different file unless
// --accept-other-file is given, which tests use), validate every row, derive time zones from the tz database's zone.tab,
// then stage and publish the version in ONE psql transaction (ON_ERROR_STOP). Nothing is downloaded. Database settings come
// from the standard PG* environment variables; PGDATABASE must be given explicitly.
// --dry-run validates and reports without touching a database.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { prepareDataset, sha256Hex, SOURCE_NAME, DatasetError } from '../packages/airports/src/dataset.ts';
import { PINNED_SOURCE } from '../packages/airports/src/pinned.ts';
import { importSql } from '../packages/airports/src/import-sql.ts';
import { parseZoneTab } from '../packages/airports/src/time-zones.ts';

const { values } = parseArgs({
  options: {
    csv: { type: 'string' },
    'zone-tab': { type: 'string', default: '/usr/share/zoneinfo/zone.tab' },
    'dry-run': { type: 'boolean', default: false },
    'accept-other-file': { type: 'boolean', default: false },
  },
});

function fail(message) {
  process.stderr.write(`import-airports: ${message}\n`);
  process.exit(1);
}

if (!values.csv) fail('--csv <path> is required');

const bytes = readFileSync(values.csv);
const sha = sha256Hex(bytes);
if (sha !== PINNED_SOURCE.sha256 && !values['accept-other-file']) {
  fail(`the file's SHA-256 is ${sha}, not the pinned ${PINNED_SOURCE.sha256}. Refusing to import an unrecognised file.`);
}

const zoneTabBytes = readFileSync(values['zone-tab']);
const tzdataSha256 = sha256Hex(zoneTabBytes);
const zones = parseZoneTab(zoneTabBytes.toString('utf8'));

let dataset;
try {
  dataset = prepareDataset(bytes, zones);
} catch (error) {
  if (error instanceof DatasetError) {
    for (const problem of error.problems.slice(0, 50)) process.stderr.write(`  ${problem}\n`);
    fail(`${error.problems.length} validation problem(s); nothing was imported`);
  }
  throw error;
}

const report = {
  source: SOURCE_NAME,
  sourceSha256: dataset.sourceSha256,
  sourceBytes: dataset.sourceBytes,
  pinned: sha === PINNED_SOURCE.sha256,
  tzdataSha256,
  stats: dataset.stats,
};

if (values['dry-run']) {
  process.stdout.write(`${JSON.stringify({ ...report, mode: 'dry-run' }, null, 2)}\n`);
  process.exit(0);
}

if (!process.env.PGDATABASE) fail('PGDATABASE must be set explicitly (the importer never guesses a database)');

const psql = (input) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tA', '-f', '-'], {
  input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 256, stdio: ['pipe', 'pipe', 'pipe'],
});

const existing = psql(`select count(*) from public.airport_dataset_versions where source_sha256 = '${sha}' and status = 'published';\n`).trim();
if (existing !== '0') {
  process.stdout.write(`${JSON.stringify({ ...report, mode: 'already-published', changed: false })}\n`);
  process.exit(0);
}

const versionId = randomUUID();
try {
  const output = psql(importSql({ versionId, sourceName: SOURCE_NAME, dataset, tzdataSha256 }));
  process.stdout.write(`${JSON.stringify({ ...report, mode: 'published', changed: true, versionId, psqlOutput: output.trim() })}\n`);
} catch (error) {
  // Only psql's first ERROR line is shown: it names the rule that refused (a GO code or a constraint). The statement text
  // psql prints after it is not shown, so the file's contents are never echoed.
  const raw = String(error.stderr ?? '').split('\n').find((text) => text.includes('ERROR:')) ?? '';
  const reason = raw.slice(raw.indexOf('ERROR:') >= 0 ? raw.indexOf('ERROR:') : 0).slice(0, 300) || 'no database message';
  fail(`publication was refused and rolled back (${reason}). No airport rows were changed.`);
}
