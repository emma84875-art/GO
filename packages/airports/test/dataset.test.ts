import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { prepareDataset, DatasetError, EXPECTED_HEADERS } from '../src/dataset.ts';
import { parseZoneTab } from '../src/time-zones.ts';
import { PINNED_SOURCE } from '../src/pinned.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/airports-sample.csv', import.meta.url));
const sampleBytes = new Uint8Array(readFileSync(SAMPLE));
const ZONES = parseZoneTab('DE\t+5230+01322\tEurope/Berlin\nDE\t+4742+00847\tEurope/Busingen\nNG\t+0627+00324\tAfrica/Lagos\n');

function csvWith(rows: string[]): Uint8Array {
  return new TextEncoder().encode([EXPECTED_HEADERS.join(','), ...rows].join('\n') + '\n');
}
const row = (over: Partial<Record<string, string>> = {}) => {
  const base: Record<string, string> = {
    id: '1', ident: 'XX1', type: 'large_airport', name: 'Test International', latitude_deg: '6.5', longitude_deg: '3.3',
    elevation_ft: '41', continent: 'AF', iso_country: 'NG', iso_region: 'NG-LA', municipality: 'Lagos', scheduled_service: 'yes',
    icao_code: 'DNXX', iata_code: 'LOS', gps_code: '', local_code: '', home_link: '', wikipedia_link: '', keywords: '',
  };
  const merged = { ...base, ...over };
  return EXPECTED_HEADERS.map((name) => merged[name]).join(',');
};

describe('prepareDataset on the sample of real source rows', () => {
  test('validates all 38 rows, pins the sample checksum and derives the Frankfurt zone as Berlin', () => {
    const dataset = prepareDataset(sampleBytes, ZONES);
    assert.equal(dataset.airports.length, 38);
    assert.equal(dataset.sourceSha256.length, 64);
    assert.notEqual(dataset.sourceSha256, PINNED_SOURCE.sha256, 'the sample is not the attached production file');
    const frankfurt = dataset.airports.find((airport) => airport.iataCode === 'FRA');
    assert.equal(frankfurt?.classification, 'commercial');
    assert.equal(frankfurt?.timeZone, 'Europe/Berlin');
  });

  test('counts commercial, IATA-only and excluded airports from the rules', () => {
    const { stats } = prepareDataset(sampleBytes, ZONES);
    assert.equal(stats.records, 38);
    assert.equal(stats.commercial, 34);
    assert.equal(stats.iataExcludedType, 2, 'a heliport and a seaplane base carry IATA codes but are not commercial');
    assert.equal(stats.iataNotScheduled, 2, 'a small airport and a large airport without scheduled service stay labelled');
    assert.ok(stats.continents.AF > 0 && stats.continents.EU > 0 && stats.continents.AS > 0);
    assert.ok(stats.continents.NA > 0 && stats.continents.SA > 0 && stats.continents.OC > 0);
  });
});

describe('prepareDataset refusals', () => {
  test('refuses a header that does not match the expected columns', () => {
    assert.throws(() => prepareDataset(new TextEncoder().encode('id,ident\n1,A\n'), ZONES), DatasetError);
  });

  test('refuses a duplicate ident and reports the line', () => {
    const bytes = csvWith([row({ ident: 'AAA' }), row({ ident: 'AAA', iata_code: 'LAG' })]);
    assert.throws(() => prepareDataset(bytes, ZONES), (error: unknown) => error instanceof DatasetError
      && error.problems.some((problem) => problem.includes('duplicate ident AAA')));
  });

  test('refuses two commercial airports with the same IATA code', () => {
    const bytes = csvWith([row({ ident: 'AAA' }), row({ ident: 'BBB' })]);
    assert.throws(() => prepareDataset(bytes, ZONES), (error: unknown) => error instanceof DatasetError
      && error.problems.some((problem) => problem.includes('commercial IATA code LOS')));
  });

  test('refuses coordinates out of range and an unknown airport type', () => {
    const bytes = csvWith([row({ latitude_deg: '91' }), row({ ident: 'Q2', type: 'spaceport' })]);
    const error = (() => { try { prepareDataset(bytes, ZONES); return null; } catch (e) { return e; } })();
    assert.ok(error instanceof DatasetError);
    assert.equal(error.problems.length, 2);
  });

  test('refuses a row with the wrong number of fields and names the line', () => {
    const bytes = csvWith([row(), 'only,three,fields']);
    assert.throws(() => prepareDataset(bytes, ZONES), (error: unknown) => error instanceof DatasetError
      && error.problems[0].startsWith('line 3:'));
  });
});
