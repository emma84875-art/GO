// Static checks for scripts/import-airports.mjs: the importer must use the pooled pg driver, never a psql process, and must
// roll back a refused publication. The database path itself is covered by the disposable-database tests in scripts/test-db.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = readFileSync(fileURLToPath(new URL('./import-airports.mjs', import.meta.url)), 'utf8');

test('the importer starts no psql process and imports no child_process', () => {
  assert.doesNotMatch(SOURCE, /\bpsql\b\(|execFileSync|child_process|spawn\(/);
  assert.doesNotMatch(SOURCE, /'psql'/);
});

test('the importer uses the pooled runtime client with verified TLS settings', () => {
  assert.match(SOURCE, /await import\('\.\.\/apps\/api\/src\/pg-runtime\.ts'\)/);
  assert.match(SOURCE, /client = createPgClient\(process\.env\)/);
});

test('the existing-version check is parameterised, not interpolated', () => {
  assert.match(SOURCE, /source_sha256 = \$1 and status = 'published'/);
  assert.doesNotMatch(SOURCE, /source_sha256 = '\$\{sha\}'/);
});

test('the existing-version count is compared as a number (int4 arrives as text from the pooled runtime)', () => {
  assert.match(SOURCE, /Number\(existing\.rows\[0\]\.n\) !== 0/);
  assert.doesNotMatch(SOURCE, /existing\.rows\[0\]\.n !== 0/);
});

test('a refused publication is rolled back and reports only the first database line', () => {
  assert.match(SOURCE, /await client\.query\('rollback'\)\.catch/);
  assert.match(SOURCE, /const first = String\(error\?\.message \?\? ''\)\.split\('\\n'\)\[0\]/);
  assert.match(SOURCE, /No airport rows were changed/);
});

test('the success report no longer carries psql output', () => {
  assert.doesNotMatch(SOURCE, /psqlOutput/);
});
