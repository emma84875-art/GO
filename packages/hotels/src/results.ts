// Filtering and sorting of hotel results. Pure functions over PropertyResult values, so the server and the browser agree.

import type { PropertyResult } from './search.ts';

export type HotelSort = 'price' | 'stars' | 'name';
export const HOTEL_SORTS: readonly HotelSort[] = ['price', 'stars', 'name'];

export interface HotelFilters {
  amenities?: readonly string[]; // a property must offer every amenity listed
  maxTotalMinor?: number | null; // the cheapest available room must cost no more than this
  availableOnly?: boolean; // hide properties with no bookable room for this stay
  minStars?: number | null;
}

export function filterHotelResults(results: readonly PropertyResult[], filters: HotelFilters = {}): PropertyResult[] {
  const wanted = filters.amenities ?? [];
  return results.filter((property) => {
    if (wanted.some((amenity) => !property.amenities.includes(amenity))) return false;
    if (filters.availableOnly && property.fromTotalMinor === null) return false;
    if (filters.maxTotalMinor !== undefined && filters.maxTotalMinor !== null) {
      if (property.fromTotalMinor === null || property.fromTotalMinor > filters.maxTotalMinor) return false;
    }
    if (filters.minStars !== undefined && filters.minStars !== null && property.starRating < filters.minStars) return false;
    return true;
  });
}

// Price puts the cheapest bookable stay first and properties with nothing bookable last. Stars puts the highest rating
// first. Name is alphabetical. Ties fall back to name, so the order is always the same for the same results.
export function sortHotelResults(results: readonly PropertyResult[], sort: HotelSort = 'price'): PropertyResult[] {
  const byName = (a: PropertyResult, b: PropertyResult) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const copy = [...results];
  if (sort === 'name') return copy.sort(byName);
  if (sort === 'stars') return copy.sort((a, b) => b.starRating - a.starRating || byName(a, b));
  return copy.sort((a, b) => {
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
