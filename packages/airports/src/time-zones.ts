// Time zones for airports. OurAirports has no time-zone column. An airport gets an IANA zone only when its country has a
// single zone in the tz database; multi-zone countries are left unknown rather than guessed. The
// zone list comes from the system tz database's zone.tab, and the importer records that file's checksum.

export interface ZoneReference {
  readonly name: string; // IANA zone name
  readonly country: string; // ISO 3166-1 alpha-2
  readonly latitude: number;
  readonly longitude: number;
}

// zone.tab coordinates look like +4042-07400 (latitude DDMM or DDMMSS, longitude DDDMM or DDDMMSS).
function parseCoordinate(text: string, degreeDigits: number): number {
  const sign = text[0] === '-' ? -1 : 1;
  const digits = text.slice(1);
  const degrees = Number(digits.slice(0, degreeDigits));
  const minutes = Number(digits.slice(degreeDigits, degreeDigits + 2));
  const seconds = digits.length > degreeDigits + 2 ? Number(digits.slice(degreeDigits + 2, degreeDigits + 4)) : 0;
  return sign * (degrees + minutes / 60 + seconds / 3600);
}

export function parseZoneTab(text: string): ZoneReference[] {
  const zones: ZoneReference[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '' || raw.startsWith('#')) continue;
    const parts = raw.split('\t');
    const [country, coordinates, name] = [parts[0], parts[1], parts[2]];
    const match = /^([+-]\d{4,6})([+-]\d{5,7})$/.exec(coordinates ?? '');
    if (!country || !name || !match) throw new Error(`zone.tab line is not understood: ${raw.slice(0, 60)}`);
    zones.push({
      name,
      country,
      latitude: parseCoordinate(match[1], 2),
      longitude: parseCoordinate(match[2], 3),
    });
  }
  return zones;
}

// Zones that zone.tab lists under a country but that do not describe the country's main territory. Busingen is a German
// exclave inside Switzerland that follows Swiss rules; an airport in Germany uses the main German zone instead.
export const EXCLUDED_ZONES: ReadonlySet<string> = new Set(['Europe/Busingen']);

// The airport's time zone when its country has exactly one zone (after the exclusions above). Countries with several
// zones (United States, Canada, Brazil, Australia, Russia, Mexico and others) return null: a nearest-reference rule put
// Seattle in America/Boise, an hour out, so the catalogue leaves those airports unknown until a region-level map exists.
export function singleZoneFor(zones: readonly ZoneReference[], country: string): string | null {
  const names = zones
    .filter((zone) => zone.country === country && !EXCLUDED_ZONES.has(zone.name))
    .map((zone) => zone.name);
  return names.length === 1 ? names[0] : null;
}
