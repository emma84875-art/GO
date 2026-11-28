// Airport lookup and autocomplete. The dataset below is INCOMPLETE development fixture data: ten airports, not
// every airport. It drives suggestions only. Validation checks the code FORMAT (three letters), not membership in
// this list, so a valid airport outside the fixture is accepted until the global dataset is integrated.
// LAUNCH BLOCKER: before production launch, replace this list with a complete, licensed or public IATA-derived
// dataset and verify it (see docs/07). No licence has been purchased. OurAirports publishes its data as public
// domain (ourairports.com/data), but its airports.csv has NOT been downloaded or verified, so it is not integrated.

import { countryName } from '../../core/src/countries.ts';

export interface Airport {
  readonly iata: string;
  readonly name: string;
  readonly city: string;
  readonly country: string; // ISO 3166-1 alpha-2
  readonly timeZone: string; // IANA
  readonly source: 'development-fixture';
}

const FIXTURE: readonly Airport[] = [
  { iata: 'LOS', name: 'Murtala Muhammed International', city: 'Lagos', country: 'NG', timeZone: 'Africa/Lagos', source: 'development-fixture' },
  { iata: 'ABV', name: 'Nnamdi Azikiwe International', city: 'Abuja', country: 'NG', timeZone: 'Africa/Lagos', source: 'development-fixture' },
  { iata: 'PHC', name: 'Port Harcourt International', city: 'Port Harcourt', country: 'NG', timeZone: 'Africa/Lagos', source: 'development-fixture' },
  { iata: 'KAN', name: 'Mallam Aminu Kano International', city: 'Kano', country: 'NG', timeZone: 'Africa/Lagos', source: 'development-fixture' },
  { iata: 'ACC', name: 'Kotoka International', city: 'Accra', country: 'GH', timeZone: 'Africa/Accra', source: 'development-fixture' },
  { iata: 'LHR', name: 'London Heathrow', city: 'London', country: 'GB', timeZone: 'Europe/London', source: 'development-fixture' },
  { iata: 'DXB', name: 'Dubai International', city: 'Dubai', country: 'AE', timeZone: 'Asia/Dubai', source: 'development-fixture' },
  { iata: 'JFK', name: 'John F. Kennedy International', city: 'New York', country: 'US', timeZone: 'America/New_York', source: 'development-fixture' },
  { iata: 'CDG', name: 'Charles de Gaulle', city: 'Paris', country: 'FR', timeZone: 'Europe/Paris', source: 'development-fixture' },
  { iata: 'IST', name: 'Istanbul Airport', city: 'Istanbul', country: 'TR', timeZone: 'Europe/Istanbul', source: 'development-fixture' },
];

export function findAirport(iata: string): Airport | undefined {
  return FIXTURE.find((airport) => airport.iata === iata);
}

// Ranks matches: exact airport code first, then code prefix, city prefix, city contains,
// airport name contains, then country code or country name. Country names come from the
// same ISO list the passenger and document fields use.
export function searchAirports(query: string, limit = 8): readonly Airport[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return [];

  const scored: { airport: Airport; score: number }[] = [];
  for (const airport of FIXTURE) {
    const code = airport.iata.toLowerCase();
    const city = airport.city.toLowerCase();
    const name = airport.name.toLowerCase();
    const country = airport.country.toLowerCase();
    const countryFullName = (countryName(airport.country) ?? '').toLowerCase();
    let score = 0;
    if (code === q) score = 100;
    else if (code.startsWith(q)) score = 80;
    else if (city.startsWith(q)) score = 60;
    else if (city.includes(q)) score = 40;
    else if (name.includes(q)) score = 20;
    else if (country === q) score = 15;
    else if (countryFullName.startsWith(q)) score = 14;
    else if (countryFullName.includes(q)) score = 10;
    if (score > 0) scored.push({ airport, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.airport.iata.localeCompare(b.airport.iata))
    .slice(0, limit)
    .map((entry) => entry.airport);
}
