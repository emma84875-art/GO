// Search, validation, sorting and pricing for holiday packages and cruise sailings. Pure functions with no DOM and
// no network, so the unit tests can exercise them directly. Money is kept in kobo (minor units) and never in floats.

export const MAX_TRAVELLERS = 9;
export const DEFAULT_TRAVELLERS = 2;
export const NIGHT_BANDS = {
  any: { label: 'Any length', min: 0, max: Infinity },
  short: { label: '3 to 5 nights', min: 3, max: 5 },
  medium: { label: '6 to 8 nights', min: 6, max: 8 },
  long: { label: '9 nights or more', min: 9, max: Infinity },
};
export const HOLIDAY_SORTS = {
  price_asc: 'Lowest price',
  price_desc: 'Highest price',
  duration_asc: 'Shortest first',
  rating_desc: 'Highest rated',
};
export const CRUISE_SORTS = {
  price_asc: 'Lowest price',
  price_desc: 'Highest price',
  duration_asc: 'Shortest first',
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function nairaToKobo(naira) {
  return Math.round(naira * 100);
}

// Parses a whole-number traveller count. Returns null when the text is not a whole number in range.
export function parseTravellers(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const count = Number(text);
  return count >= 1 && count <= MAX_TRAVELLERS ? count : null;
}

// Returns an object of field messages. An empty object means the search is valid.
export function validateHolidaySearch({ destination, start, travellers }, today) {
  const errors = {};
  if (!String(destination ?? '').trim()) errors.destination = 'Enter a destination, such as a city, region or country.';
  if (!isIsoDate(start)) errors.start = 'Choose a start date.';
  else if (today && start < today) errors.start = 'Choose a start date that is today or later.';
  if (parseTravellers(travellers) === null) errors.travellers = `Choose between 1 and ${MAX_TRAVELLERS} travellers.`;
  return errors;
}

export function validateCruiseSearch({ port, start, nights }, today) {
  const errors = {};
  if (!String(port ?? '').trim()) errors.port = 'Enter a departure port, such as a city or country.';
  if (!isIsoDate(start)) errors.start = 'Choose a sailing start date.';
  else if (today && start < today) errors.start = 'Choose a start date that is today or later.';
  if (!Object.prototype.hasOwnProperty.call(NIGHT_BANDS, nights ?? 'any')) errors.nights = 'Choose a trip length.';
  return errors;
}

// Case-insensitive text match. Every word typed must appear in one of the searchable fields.
export function matchesText(fields, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function nightsInBand(nights, band) {
  const range = NIGHT_BANDS[band ?? 'any'];
  return nights >= range.min && nights <= range.max;
}

function sortItems(items, sort, priceOf) {
  const copy = [...items];
  const compareName = (a, b) => a.name.localeCompare(b.name);
  switch (sort) {
    case 'price_desc':
      return copy.sort((a, b) => priceOf(b) - priceOf(a) || compareName(a, b));
    case 'duration_asc':
      return copy.sort((a, b) => a.nights - b.nights || priceOf(a) - priceOf(b) || compareName(a, b));
    case 'rating_desc':
      return copy.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || compareName(a, b));
    case 'price_asc':
    default:
      return copy.sort((a, b) => priceOf(a) - priceOf(b) || compareName(a, b));
  }
}

export function searchHolidays(packages, { destination = '', travellers = DEFAULT_TRAVELLERS, sort = 'price_asc' } = {}) {
  const matches = packages.filter((pkg) =>
    matchesText([pkg.name, pkg.destination, pkg.country, pkg.region], destination));
  return sortItems(matches, sort, (pkg) => pkg.perPersonNaira * travellers);
}

// The lowest per-person fare in naira among cabins that are not sold out. Falls back to every cabin when all are sold out.
export function lowestCabinNaira(sailing) {
  const open = sailing.cabins.filter((cabin) => cabin.availability !== 'Sold out');
  const pool = open.length > 0 ? open : sailing.cabins;
  return Math.min(...pool.map((cabin) => cabin.perPersonNaira));
}

export function searchCruises(sailings, { port = '', nights = 'any', sort = 'price_asc' } = {}) {
  const matches = sailings.filter((sailing) =>
    matchesText([sailing.name, sailing.departurePort, sailing.departureCountry, sailing.line, ...sailing.ports], port)
    && nightsInBand(sailing.nights, nights));
  return sortItems(matches, sort, (sailing) => lowestCabinNaira(sailing));
}

// Price breakdown for a holiday package. Amounts are in kobo.
export function holidayPriceBreakdown(pkg, travellers) {
  const perPerson = nairaToKobo(pkg.perPersonNaira);
  return {
    travellers,
    perPerson,
    subtotal: perPerson * travellers,
    total: perPerson * travellers,
    currency: 'NGN',
  };
}

// Price breakdown for one cabin. Amounts are in kobo.
export function cruisePriceBreakdown(cabin, travellers) {
  const perPerson = nairaToKobo(cabin.perPersonNaira);
  return {
    travellers,
    perPerson,
    subtotal: perPerson * travellers,
    total: perPerson * travellers,
    currency: 'NGN',
  };
}

export function findById(items, id) {
  return items.find((item) => item.id === id) ?? null;
}

export function findCabin(sailing, category) {
  return sailing.cabins.find((cabin) => cabin.category === category) ?? null;
}

// Plural helper for simple nouns in page copy.
export function countWord(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}
