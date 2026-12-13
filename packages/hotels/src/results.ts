// Filtering and sorting of hotel results. Pure functions over PropertyResult values, so the server and the browser agree.
//
// Money rule: amounts are compared only within one currency. There is no conversion here, so a price limit needs the
// currency it is in, and results priced in any other currency are left out of a price-limited list. A price sort groups
// results by currency code before the price, so two currencies never interleave.

import type { PropertyResult } from './input.ts';

export type HotelSort = 'price' | 'stars' | 'name';
export const HOTEL_SORTS: readonly HotelSort[] = ['price', 'stars', 'name'];

// Minor units per major unit, for the currencies GO prices hotels in (ISO 4217 exponent 2). A currency not listed has no
// price limit, because the scale that a whole-amount limit would need is not known here.
const MINOR_PER_MAJOR: Readonly<Record<string, number>> = { NGN: 100, GBP: 100, USD: 100, EUR: 100 };

export function minorPerMajor(currency: string): number | null {
  return Object.prototype.hasOwnProperty.call(MINOR_PER_MAJOR, currency) ? MINOR_PER_MAJOR[currency] : null;
}

export interface HotelFilters {
  amenities?: readonly string[]; // a property must offer every amenity listed
  currency?: string | null; // the currency the price limit is in; required with maxTotalMinor
  maxTotalMinor?: number | null; // the cheapest available room must cost no more than this, in `currency`
  availableOnly?: boolean; // hide properties with no bookable room for this stay
  minStars?: number | null;
}

// The distinct currencies in a result set, sorted by code.
export function currenciesIn(results: readonly PropertyResult[]): string[] {
  return [...new Set(results.map((property) => property.currency))].sort();
}

export function filterHotelResults(results: readonly PropertyResult[], filters: HotelFilters = {}): PropertyResult[] {
  const wanted = filters.amenities ?? [];
  const capped = filters.maxTotalMinor !== undefined && filters.maxTotalMinor !== null;
  if (capped && !filters.currency) throw new RangeError('A price limit needs the currency it is in.');
  return results.filter((property) => {
    if (wanted.some((amenity) => !property.amenities.includes(amenity))) return false;
    if (filters.availableOnly && property.fromTotalMinor === null) return false;
    if (capped) {
      // Another currency cannot be compared with this limit, so it is not shown in a price-limited list.
      if (property.currency !== filters.currency) return false;
      if (property.fromTotalMinor === null || property.fromTotalMinor > (filters.maxTotalMinor as number)) return false;
    }
    if (filters.minStars !== undefined && filters.minStars !== null && property.starRating < filters.minStars) return false;
    return true;
  });
}

// Price puts the cheapest bookable stay first within each currency (currencies in code order) and properties with nothing
// bookable last. Stars puts the highest rating first. Name is alphabetical. Ties fall back to name, so the order is always
// the same for the same results.
export function sortHotelResults(results: readonly PropertyResult[], sort: HotelSort = 'price'): PropertyResult[] {
  const byName = (a: PropertyResult, b: PropertyResult) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const copy = [...results];
  if (sort === 'name') return copy.sort(byName);
  if (sort === 'stars') return copy.sort((a, b) => b.starRating - a.starRating || byName(a, b));
  return copy.sort((a, b) => {
    if (a.currency !== b.currency) return a.currency < b.currency ? -1 : 1;
    if (a.fromTotalMinor === null && b.fromTotalMinor === null) return byName(a, b);
    if (a.fromTotalMinor === null) return 1;
    if (b.fromTotalMinor === null) return -1;
    return a.fromTotalMinor - b.fromTotalMinor || byName(a, b);
  });
}

// The amenities that appear in any of the results, sorted, for the filter choices.
export function amenitiesIn(results: readonly PropertyResult[]): string[] {
  return [...new Set(results.flatMap((property) => property.amenities))].sort();
}
