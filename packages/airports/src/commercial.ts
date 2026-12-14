// Which airports may appear as flight destinations in customer search. The rules are written here once and documented in
// docs/32-airport-catalogue.md. An airport is COMMERCIAL only when all of these hold:
//   1. it has a three-letter IATA code (a passenger airport code, not a local or ICAO code);
//   2. its OurAirports type is large_airport, medium_airport or small_airport (not heliport, seaplane_base, balloonport or closed);
//   3. its scheduled_service flag is "yes".
// Everything else is kept in the dataset, labelled, and is never offered as a commercial destination. Airports with an IATA
// code but no scheduled service (for example Dakar, DKR, which is large_airport with scheduled_service "no") are kept as
// "iata_not_scheduled" so the gap is visible rather than hidden.

export const COMMERCIAL_TYPES: ReadonlySet<string> = new Set(['large_airport', 'medium_airport', 'small_airport']);
export const KNOWN_TYPES: ReadonlySet<string> = new Set([
  'large_airport', 'medium_airport', 'small_airport', 'heliport', 'seaplane_base', 'balloonport', 'closed',
]);

export type AirportClass = 'commercial' | 'iata_not_scheduled' | 'iata_excluded_type' | 'no_iata';

export function classifyAirport(input: { type: string; iata: string; scheduledService: boolean }): AirportClass {
  if (input.iata === '') return 'no_iata';
  if (!COMMERCIAL_TYPES.has(input.type)) return 'iata_excluded_type';
  return input.scheduledService ? 'commercial' : 'iata_not_scheduled';
}
