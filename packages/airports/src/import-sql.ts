// Builds the one SQL transaction that stages and publishes an airport version. The importer runs it with psql and
// ON_ERROR_STOP, so any refusal (from airport_publish or from a constraint) rolls back every row of the import.

import type { PreparedDataset } from './dataset.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BATCH = 500;

function literal(value: string | number | boolean | null): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('a number in the import is not finite');
    return String(value);
  }
  if (value.includes('\0')) throw new Error('NUL bytes cannot be imported');
  return `'${value.replace(/'/g, "''")}'`;
}

export interface ImportSqlInput {
  readonly versionId: string;
  readonly sourceName: string;
  readonly dataset: PreparedDataset;
  readonly tzdataSha256: string;
}

export function importSql(input: ImportSqlInput): string {
  if (!UUID.test(input.versionId)) throw new Error('version id must be a lower-case UUID');
  if (!/^[0-9a-f]{64}$/.test(input.tzdataSha256)) throw new Error('tzdata checksum is malformed');
  const { dataset } = input;
  const commercial = dataset.airports.filter((airport) => airport.classification === 'commercial').length;
  const lines: string[] = [];
  lines.push('begin;');
  // A staged leftover from an earlier failed attempt at this same file is discarded (its rows cascade).
  lines.push(`delete from public.airport_dataset_versions where source_sha256 = ${literal(dataset.sourceSha256)} and status = 'staged';`);
  lines.push([
    'insert into public.airport_dataset_versions',
    '(id, source_name, source_sha256, source_bytes, tzdata_sha256, status, record_count, commercial_count, stats)',
    `values (${literal(input.versionId)}, ${literal(input.sourceName)}, ${literal(dataset.sourceSha256)}, ${literal(dataset.sourceBytes)},`,
    `${literal(input.tzdataSha256)}, 'staged', ${literal(dataset.airports.length)}, ${literal(commercial)},`,
    `${literal(JSON.stringify(dataset.stats))}::jsonb);`,
  ].join(' '));

  const columns = [
    'version_id', 'ident', 'source_id', 'airport_type', 'name', 'latitude', 'longitude', 'elevation_ft', 'continent',
    'country_code', 'region_code', 'municipality', 'scheduled_service', 'icao_code', 'iata_code', 'gps_code', 'local_code',
    'home_link', 'wikipedia_link', 'keywords', 'time_zone', 'classification',
  ];
  for (let start = 0; start < dataset.airports.length; start += BATCH) {
    const batch = dataset.airports.slice(start, start + BATCH);
    const tuples = batch.map((airport) => `(${[
      literal(input.versionId), literal(airport.ident), literal(airport.sourceId), literal(airport.type), literal(airport.name),
      literal(airport.latitude), literal(airport.longitude), literal(airport.elevationFt), literal(airport.continent),
      literal(airport.countryCode), literal(airport.regionCode), literal(airport.municipality), literal(airport.scheduledService),
      literal(airport.icaoCode), literal(airport.iataCode), literal(airport.gpsCode), literal(airport.localCode),
      literal(airport.homeLink), literal(airport.wikipediaLink), literal(airport.keywords), literal(airport.timeZone),
      literal(airport.classification),
    ].join(', ')})`);
    lines.push(`insert into public.airport_staging (${columns.join(', ')}) values\n${tuples.join(',\n')};`);
  }
  lines.push(`select public.airport_publish(${literal(input.versionId)});`);
  lines.push('commit;');
  return `${lines.join('\n')}\n`;
}
