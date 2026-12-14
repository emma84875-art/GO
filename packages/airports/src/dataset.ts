// Turns the OurAirports airports.csv text into validated airport records. Validation is strict: a malformed row stops the
// import with its line number, so nothing is dropped silently. Rows are never skipped for being inconvenient; the only
// rows excluded from commercial search are the ones the rules in commercial.ts name, and they stay in the dataset.

import { createHash } from 'node:crypto';

import { parseCsv } from './csv.ts';
import { classifyAirport, KNOWN_TYPES, type AirportClass } from './commercial.ts';
import { singleZoneFor, type ZoneReference } from './time-zones.ts';

export const SOURCE_NAME = 'OurAirports airports.csv (ourairports.com/data, public domain)';

export const EXPECTED_HEADERS = [
  'id', 'ident', 'type', 'name', 'latitude_deg', 'longitude_deg', 'elevation_ft', 'continent', 'iso_country', 'iso_region',
  'municipality', 'scheduled_service', 'icao_code', 'iata_code', 'gps_code', 'local_code', 'home_link', 'wikipedia_link', 'keywords',
] as const;

const CONTINENTS: ReadonlySet<string> = new Set(['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA']);

export interface PreparedAirport {
  readonly sourceId: number;
  readonly ident: string;
  readonly type: string;
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly elevationFt: number | null;
  readonly continent: string;
  readonly countryCode: string;
  readonly regionCode: string;
  readonly municipality: string | null;
  readonly scheduledService: boolean;
  readonly icaoCode: string | null;
  readonly iataCode: string | null;
  readonly gpsCode: string | null;
  readonly localCode: string | null;
  readonly homeLink: string | null;
  readonly wikipediaLink: string | null;
  readonly keywords: string | null;
  readonly timeZone: string | null;
  readonly classification: AirportClass;
}

export interface DatasetStats {
  readonly records: number;
  readonly iataCoded: number;
  readonly scheduledService: number;
  readonly iataAndScheduled: number;
  readonly commercial: number;
  readonly iataNotScheduled: number;
  readonly iataExcludedType: number;
  readonly withMunicipality: number;
  readonly countries: number;
  readonly countriesWithCommercial: number;
  readonly continents: Readonly<Record<string, number>>;
  readonly commercialContinents: Readonly<Record<string, number>>;
  readonly types: Readonly<Record<string, number>>;
}

export interface PreparedDataset {
  readonly sourceSha256: string;
  readonly sourceBytes: number;
  readonly airports: readonly PreparedAirport[];
  readonly stats: DatasetStats;
}

export class DatasetError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`The airport source file failed validation with ${problems.length} problem(s). First: ${problems[0]}`);
    this.name = 'DatasetError';
    this.problems = problems;
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function optional(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

// Reads the source file text and prepares records. `zones` comes from the tz database's zone.tab; pass [] to skip time zones.
export function prepareDataset(bytes: Uint8Array, zones: readonly ZoneReference[]): PreparedDataset {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const table = parseCsv(text);
  const problems: string[] = [];
  const header = table[0] ?? [];
  if (header.length !== EXPECTED_HEADERS.length || EXPECTED_HEADERS.some((name, index) => header[index] !== name)) {
    throw new DatasetError([`header does not match the expected OurAirports columns (found ${header.length} columns)`]);
  }

  const airports: PreparedAirport[] = [];
  const seenIdent = new Set<string>();
  const seenCommercialIata = new Map<string, string>();

  for (let index = 1; index < table.length; index += 1) {
    const fields = table[index];
    const line = index + 1;
    if (fields.length === 1 && fields[0] === '') continue; // blank line at the end of the file
    if (fields.length !== EXPECTED_HEADERS.length) {
      problems.push(`line ${line}: ${fields.length} fields, expected ${EXPECTED_HEADERS.length}`);
      continue;
    }
    const v = Object.fromEntries(EXPECTED_HEADERS.map((name, position) => [name, fields[position]])) as Record<string, string>;
    const sourceId = Number(v.id);
    const latitude = Number(v.latitude_deg);
    const longitude = Number(v.longitude_deg);
    const ident = v.ident.trim();
    const iata = v.iata_code.trim();
    const scheduled = v.scheduled_service.trim();
    const elevation = optional(v.elevation_ft);
    if (!Number.isSafeInteger(sourceId) || sourceId <= 0) problems.push(`line ${line}: id is not a positive integer`);
    if (ident === '') problems.push(`line ${line}: ident is empty`);
    if (seenIdent.has(ident)) problems.push(`line ${line}: duplicate ident ${ident}`);
    seenIdent.add(ident);
    if (!KNOWN_TYPES.has(v.type)) problems.push(`line ${line}: unknown type "${v.type}"`);
    if (v.name.trim() === '') problems.push(`line ${line}: name is empty`);
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      problems.push(`line ${line}: coordinates are out of range`);
    }
    if (elevation !== null && !/^-?\d+$/.test(elevation)) problems.push(`line ${line}: elevation_ft is not a whole number`);
    if (!CONTINENTS.has(v.continent)) problems.push(`line ${line}: continent "${v.continent}" is not recognised`);
    if (!/^[A-Z]{2}$/.test(v.iso_country)) problems.push(`line ${line}: iso_country "${v.iso_country}" is not a two-letter code`);
    if (!['yes', 'no', ''].includes(scheduled)) problems.push(`line ${line}: scheduled_service "${scheduled}" is not yes or no`);
    if (iata !== '' && !/^[A-Z]{3}$/.test(iata)) problems.push(`line ${line}: iata_code "${iata}" is not three capital letters`);

    const scheduledService = scheduled === 'yes';
    const classification = classifyAirport({ type: v.type, iata, scheduledService });
    if (classification === 'commercial') {
      const earlier = seenCommercialIata.get(iata);
      if (earlier !== undefined) problems.push(`line ${line}: commercial IATA code ${iata} is also on ${earlier}`);
      else seenCommercialIata.set(iata, ident);
    }
    airports.push({
      sourceId,
      ident,
      type: v.type,
      name: v.name.trim(),
      latitude,
      longitude,
      elevationFt: elevation === null ? null : Number(elevation),
      continent: v.continent,
      countryCode: v.iso_country,
      regionCode: v.iso_region,
      municipality: optional(v.municipality),
      scheduledService,
      icaoCode: optional(v.icao_code),
      iataCode: iata === '' ? null : iata,
      gpsCode: optional(v.gps_code),
      localCode: optional(v.local_code),
      homeLink: optional(v.home_link),
      wikipediaLink: optional(v.wikipedia_link),
      keywords: optional(v.keywords),
      timeZone: zones.length > 0 ? singleZoneFor(zones, v.iso_country) : null,
      classification,
    });
  }

  if (problems.length > 0) throw new DatasetError(problems);
  if (airports.length === 0) throw new DatasetError(['the file has no airport rows']);
  return {
    sourceSha256: sha256Hex(bytes),
    sourceBytes: bytes.byteLength,
    airports,
    stats: computeStats(airports),
  };
}

function bump(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function computeStats(airports: readonly PreparedAirport[]): DatasetStats {
  const continents: Record<string, number> = {};
  const commercialContinents: Record<string, number> = {};
  const types: Record<string, number> = {};
  const countries = new Set<string>();
  const commercialCountries = new Set<string>();
  let iataCoded = 0;
  let scheduled = 0;
  let iataAndScheduled = 0;
  let commercial = 0;
  let iataNotScheduled = 0;
  let iataExcludedType = 0;
  let withMunicipality = 0;
  for (const airport of airports) {
    bump(continents, airport.continent);
    bump(types, airport.type);
    countries.add(airport.countryCode);
    if (airport.municipality !== null) withMunicipality += 1;
    if (airport.scheduledService) scheduled += 1;
    if (airport.iataCode !== null) iataCoded += 1;
    if (airport.iataCode !== null && airport.scheduledService) iataAndScheduled += 1;
    if (airport.classification === 'commercial') {
      commercial += 1;
      bump(commercialContinents, airport.continent);
      commercialCountries.add(airport.countryCode);
    } else if (airport.classification === 'iata_not_scheduled') iataNotScheduled += 1;
    else if (airport.classification === 'iata_excluded_type') iataExcludedType += 1;
  }
  return {
    records: airports.length,
    iataCoded,
    scheduledService: scheduled,
    iataAndScheduled,
    commercial,
    iataNotScheduled,
    iataExcludedType,
    withMunicipality,
    countries: countries.size,
    countriesWithCommercial: commercialCountries.size,
    continents,
    commercialContinents,
    types,
  };
}
