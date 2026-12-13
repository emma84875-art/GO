// Hotel search state for the browser: URL parameters, validation with the shared rules, and the filters and sorts applied to
// results the API returned. Pure functions. The rules come from packages/hotels, vendored into the build, so the form and the
// server agree on what is valid.

import { parseStay, parseHotelSearch, childAgesFromQuery } from '../vendor/packages/hotels/src/input.js';
import { MAX_GUESTS, MAX_ROOMS } from '../vendor/packages/hotels/src/stay-rules.js';
import {
  amenitiesIn,
  currenciesIn,
  filterHotelResults,
  minorPerMajor,
  sortHotelResults,
} from '../vendor/packages/hotels/src/results.js';
import { todayInLagos } from './flight-logic.js';

// The destinations come from the API (GET /api/hotels/destinations). The browser never loads the development catalogue.
export { MAX_GUESTS, MAX_ROOMS, todayInLagos, amenitiesIn };

export const HOTEL_SORT_LABELS = { price: 'Lowest price', stars: 'Star rating', name: 'Name (A to Z)' };
export const MAX_CHILDREN_IN_FORM = 4;

const wholeOr = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  return /^\d{1,3}$/.test(String(value)) ? Number(value) : Number.NaN;
};

// The stay as the form and the URL hold it. Missing values take the form's defaults; malformed values stay invalid.
export function stayFromParams(params = {}) {
  return {
    destinationId: params.destinationId ?? '',
    checkIn: params.checkIn ?? '',
    checkOut: params.checkOut ?? '',
    rooms: wholeOr(params.rooms, 1),
    adults: wholeOr(params.adults, 2),
    childAges: childAgesFromQuery(params.childAges ?? ''),
  };
}

// The URL parameters for a stay. Child ages are a comma-separated list, as the API reads them.
export function paramsFromStay(stay) {
  const params = {
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: String(stay.rooms),
    adults: String(stay.adults),
    childAges: stay.childAges.join(','),
  };
  if (stay.destinationId !== undefined) params.destinationId = stay.destinationId;
  return params;
}

export function hotelHash(path, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `#/${path}?${text}` : `#/${path}`;
}

// Validates a stay. Returns { ok: true, stay } or { ok: false, errors }.
export function checkStay(stay, today = todayInLagos()) {
  return parseStay(stay, today);
}

export function checkSearch(stay, today = todayInLagos()) {
  return parseHotelSearch(stay, today);
}

// Filters and sort options from the URL. Prices in the URL are whole major units (pounds or naira); the filter works in minor units.
export function filtersFromParams(params = {}) {
  const sort = Object.prototype.hasOwnProperty.call(HOTEL_SORT_LABELS, params.sort) ? params.sort : 'price';
  const amenities = (params.amenity ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const maxMajor = params.maxTotal === undefined || params.maxTotal === '' ? null : Number(params.maxTotal);
  return {
    sort,
    amenities,
    maxMajor: Number.isFinite(maxMajor) && maxMajor > 0 ? maxMajor : null,
    availableOnly: params.availableOnly === '1',
  };
}

export function paramsFromFilters(filters) {
  return {
    sort: filters.sort === 'price' ? undefined : filters.sort,
    amenity: filters.amenities.length > 0 ? filters.amenities.join(',') : undefined,
    maxTotal: filters.maxMajor ?? undefined,
    availableOnly: filters.availableOnly ? '1' : undefined,
  };
}

// The currency a price limit can be set in: the one currency all the results share, or null when they mix currencies.
// Amounts are never compared across currencies, and this code does no conversion.
export function priceLimitCurrency(results) {
  const currencies = currenciesIn(results);
  return currencies.length === 1 ? currencies[0] : null;
}

// Applies the filters and the sort to the results the server sent. A price limit applies only when it has a currency to
// compare in; otherwise it is not applied (the page says so).
export function applyFilters(results, filters) {
  const currency = priceLimitCurrency(results);
  const scale = currency === null ? null : minorPerMajor(currency);
  const limited = filters.maxMajor !== null && currency !== null && scale !== null;
  const filtered = filterHotelResults(results, {
    amenities: filters.amenities,
    currency: limited ? currency : null,
    maxTotalMinor: limited ? Math.round(filters.maxMajor * scale) : null,
    availableOnly: filters.availableOnly,
  });
  return sortHotelResults(filtered, filters.sort);
}

export function nightsWord(count) {
  return count === 1 ? '1 night' : `${count} nights`;
}

export function guestsWord(adults, children) {
  const total = adults + children;
  return total === 1 ? '1 guest' : `${total} guests`;
}

export function roomsWord(count) {
  return count === 1 ? '1 room' : `${count} rooms`;
}
