#!/usr/bin/env node
// Imports an OurAirports airports.csv into the airport catalogue.
//
// Usage:
//   node --experimental-strip-types scripts/import-airports.mjs --csv <path> [--zone-tab <path>] [--dry-run] [--accept-other-file]
//
// Steps: read the file once, check its SHA-256 against the pinned production checksum (refuse a different file unless
// --accept-other-file is given, which tests use), validate every row, derive time zones from the tz database's zone.tab,
// then stage and publish the version in ONE transaction (the import SQL begins and commits it). Nothing is downloaded.
// Database settings come from the standard PG* environment variables and the pooled driver's TLS settings
// (apps/api/src/pg-config.ts: PGSSLMODE=verify-full with a CA). PGDATABASE must be given explicitly.
// --dry-run validates and reports without touching a database. No psql process is started.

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

// The first line of a database message only. Constraint and GO rule messages name the rule that refused; the statement
// text and any detail or hint are not shown, so the file's contents are never echoed.
function refusalReason(error) {
  const first = String(error?.message ?? '').split('\n')[0].trim();
  return first.slice(0, 300) || 'no database message';
}

async function main() {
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

  // Loaded only here, so validation and --dry-run work without the database driver installed.
  const { createPgClient } = await import('../apps/api/src/pg-runtime.ts');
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
    fail(`database call failed (${refusalReason(error)})`);
  }

  try {
    const existing = await client.query({
      text: "select count(*)::int as n from public.airport_dataset_versions where source_sha256 = $1 and status = 'published'",
      values: [sha],
    });
    // The pooled runtime returns int4 as text (pg-runtime.ts), so the count arrives as "0", not 0.
    if (Number(existing.rows[0].n) !== 0) {
      process.stdout.write(`${JSON.stringify({ ...report, mode: 'already-published', changed: false })}\n`);
      return;
    }

    const versionId = randomUUID();
    try {
      // The import SQL is one transaction (begin; ... commit;). A failure leaves it open, so it is rolled back below.
      await client.query(importSql({ versionId, sourceName: SOURCE_NAME, dataset, tzdataSha256 }));
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      fail(`publication was refused and rolled back (${refusalReason(error)}). No airport rows were changed.`);
    }
    process.stdout.write(`${JSON.stringify({ ...report, mode: 'published', changed: true, versionId })}\n`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

await main();
