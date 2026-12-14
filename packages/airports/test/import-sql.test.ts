import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { prepareDataset } from '../src/dataset.ts';
import { importSql } from '../src/import-sql.ts';

const sampleBytes = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/airports-sample.csv', import.meta.url))));
const VERSION = '11111111-2222-4333-8444-555555555555';
const TZ = 'e2e8e31c4e10'.padEnd(64, '0');

describe('importSql', () => {
  test('stages and publishes in one transaction, publishing last', () => {
    const dataset = prepareDataset(sampleBytes, []);
    const sql = importSql({ versionId: VERSION, sourceName: 'test', dataset, tzdataSha256: TZ });
    assert.ok(sql.startsWith('begin;\n'));
    assert.ok(sql.trimEnd().endsWith('commit;'));
    assert.ok(sql.includes(`select public.airport_publish('${VERSION}');`));
    assert.ok(sql.indexOf('airport_staging') < sql.indexOf('airport_publish'));
    assert.ok(sql.includes(`delete from public.airport_dataset_versions where source_sha256 = '${dataset.sourceSha256}' and status = 'staged';`), 'stale staged runs of this file are cleared');
  });

  test('escapes single quotes in text so no value can end a literal early', () => {
    const bytes = new TextEncoder().encode(
      'id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code,local_code,home_link,wikipedia_link,keywords\n'
      + "1,ZZ1,large_airport,O'Hare Test,1.5,2.5,,AF,NG,NG-LA,Ilorin/Ogbomosho's,yes,,ABC,,,,,\n",
    );
    const sql = importSql({ versionId: VERSION, sourceName: 'test', dataset: prepareDataset(bytes, []), tzdataSha256: TZ });
    assert.ok(sql.includes("'O''Hare Test'"));
    assert.ok(sql.includes("'Ilorin/Ogbomosho''s'"));
  });

  test('refuses a malformed version id or tzdata checksum', () => {
    const dataset = prepareDataset(sampleBytes, []);
    assert.throws(() => importSql({ versionId: 'x; drop table bookings', sourceName: 't', dataset, tzdataSha256: TZ }));
    assert.throws(() => importSql({ versionId: VERSION, sourceName: 't', dataset, tzdataSha256: 'nope' }));
  });
});
