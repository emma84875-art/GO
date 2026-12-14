// Decides which country codes a search text may match. Country NAMES are matched only for texts of at least four letters,
// so a three-letter airport code such as FRA can never match France. A two-letter text matches a country only when it is
// exactly that country's code (GB, NG). Both rules are applied before the database ranks airports.

import { ISO_COUNTRIES } from '../../core/src/countries.ts';

export const MIN_COUNTRY_NAME_LENGTH = 4;

export function countryCodesFor(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return [];
  const codes = new Set<string>();
  if (/^[a-z]{2}$/.test(q)) codes.add(q.toUpperCase());
  if (q.length >= MIN_COUNTRY_NAME_LENGTH) {
    for (const country of ISO_COUNTRIES) {
      if (country.name.toLowerCase().includes(q)) codes.add(country.iso);
    }
  }
  return [...codes].sort();
}
