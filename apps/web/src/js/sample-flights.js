// Sample flight offers for the development build. Used only when no flight search service is connected and
// config.SAMPLE_INVENTORY is on. Every offer is generated here from fixed sample routes and sample carriers. The
// carriers are named "Sample Air" and the offers are labelled as sample on every page that shows them. They are not
// fares from any airline and no seat is held or sold. Routes outside the sample table return no offers, so GO never
// invents a route that the sample does not cover.
//
// This is not a supplier adapter. It is written for the browser and never calls a supplier.

import { runFlightSearch } from '../vendor/packages/flights/src/search-service.js';
import { formatMoney, money } from '../vendor/packages/core/src/money.js';
import { todayInLagos } from './lagos-date.js';

export const SAMPLE_FLIGHT_NOTICE = 'Sample flights for development. Times, fares and seats are simulated, not live. Nothing is booked.';

// Zones for the sample airports. Local times are converted with these, so each segment shows the right local time.
const AIRPORTS = {
  LOS: 'Africa/Lagos',
  ABV: 'Africa/Lagos',
  ACC: 'Africa/Accra',
  LHR: 'Europe/London',
  CDG: 'Europe/Paris',
  IST: 'Europe/Istanbul',
  DXB: 'Asia/Dubai',
  JFK: 'America/New_York',
};

// Flight time in minutes for each sample route, one direction. The reverse direction is added below.
const ROUTE_MINUTES = {
  'LOS-LHR': 425, 'LOS-CDG': 430, 'LOS-IST': 440, 'LOS-DXB': 380, 'LOS-JFK': 780, 'LOS-ACC': 90, 'ABV-LHR': 440,
  'ABV-DXB': 390, 'LHR-JFK': 480, 'LHR-CDG': 75, 'LHR-DXB': 420, 'ACC-LHR': 360, 'IST-DXB': 240,
};

// Base fare per passenger, one direction, in naira. Fare types multiply it.
const BASE_NAIRA = {
  'LOS-LHR': 620000, 'LOS-CDG': 585000, 'LOS-IST': 540000, 'LOS-DXB': 470000, 'LOS-JFK': 960000, 'LOS-ACC': 145000,
  'ABV-LHR': 640000, 'ABV-DXB': 480000, 'LHR-JFK': 720000, 'LHR-CDG': 115000, 'LHR-DXB': 510000, 'ACC-LHR': 560000,
  'IST-DXB': 260000,
};

const CARRIERS = [
  { code: 'XA', name: 'Sample Air A' },
  { code: 'XB', name: 'Sample Air B' },
];

const CABIN_MULTIPLIER = { economy: 1, premium_economy: 1.6, business: 3.2, first: 5 };

// Three fare types per flight, cheapest first.
const FARE_TYPES = [
  { id: 'basic', label: 'Basic', multiplier: 1, fare: { checkedBags: 0, cabinBags: 1, refundable: false, changeable: false, restrictions: ['No changes or refunds after booking.'] } },
  { id: 'standard', label: 'Standard', multiplier: 1.25, fare: { checkedBags: 1, cabinBags: 1, refundable: false, changeable: true, restrictions: ['Changes allowed for a fee.'] } },
  { id: 'flexible', label: 'Flexible', multiplier: 1.7, fare: { checkedBags: 2, cabinBags: 1, refundable: true, changeable: true, restrictions: [] } },
];

// Two sample departure times per route, so each search has a choice.
const DEPARTURE_TIMES = ['08:30', '16:45'];

function offsetMinutes(zone, utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const pick = (type) => Number(parts.find((part) => part.type === type).value);
  const asUtc = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour'), pick('minute'), pick('second'));
  return (asUtc - utcMs) / 60000;
}

// Converts a local date, time and IANA zone to a UTC ISO string, correcting for daylight saving at that moment.
export function localToUtc(date, time, zone) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetMinutes(zone, guess) * 60000;
  const second = guess - offsetMinutes(zone, first) * 60000;
  return new Date(second).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function addMinutesIso(iso, minutes) {
  return new Date(Date.parse(iso) + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function routeKey(origin, destination) {
  return `${origin}-${destination}`;
}

function routeMinutes(origin, destination) {
  return ROUTE_MINUTES[routeKey(origin, destination)] ?? ROUTE_MINUTES[routeKey(destination, origin)] ?? null;
}

function baseNaira(origin, destination) {
  return BASE_NAIRA[routeKey(origin, destination)] ?? BASE_NAIRA[routeKey(destination, origin)] ?? null;
}

function isSampleRoute(origin, destination) {
  return Boolean(AIRPORTS[origin] && AIRPORTS[destination] && origin !== destination && routeMinutes(origin, destination) !== null);
}

// One directed journey on one date, as a list of segments. Each sample flight is one segment.
function journeySegments(origin, destination, date, timeIndex, carrierIndex) {
  const minutes = routeMinutes(origin, destination);
  const carrier = CARRIERS[carrierIndex % CARRIERS.length];
  const time = DEPARTURE_TIMES[timeIndex % DEPARTURE_TIMES.length];
  const departureUtc = localToUtc(date, time, AIRPORTS[origin]);
  return [{
    origin,
    destination,
    departureUtc,
    arrivalUtc: addMinutesIso(departureUtc, minutes),
    departureTimeZone: AIRPORTS[origin],
    arrivalTimeZone: AIRPORTS[destination],
    carrier: carrier.code,
    flightNumber: `${carrier.code}${101 + timeIndex * 10 + carrierIndex}`,
  }];
}

// Money is kept in kobo everywhere. The sample prices are whole naira, so they are multiplied by 100 once, here.
const kobo = (naira) => naira * 100;

// Total in naira for the passenger mix. Infants travel on a lap at a tenth of the adult fare.
function totalNaira(perPerson, passengers, cabin) {
  const adults = (passengers.adults ?? 0) + (passengers.children ?? 0);
  const infants = passengers.infants ?? 0;
  const perAdult = Math.round(perPerson * CABIN_MULTIPLIER[cabin]);
  return perAdult * adults + Math.round(perAdult * 0.1) * infants;
}

// Journeys for a search, in travel order. Each journey is a directed origin, destination and date.
function journeysFor(request) {
  if (Array.isArray(request.legs) && request.legs.length > 0) {
    return request.legs.map((leg) => ({ origin: leg.origin, destination: leg.destination, date: leg.departureDate }));
  }
  const outbound = { origin: request.origin, destination: request.destination, date: request.departureDate };
  if (request.returnDate) {
    return [outbound, { origin: request.destination, destination: request.origin, date: request.returnDate }];
  }
  return [outbound];
}

// Builds the sample offers for one supplier-style request. Returns [] when any journey is outside the sample routes.
export function sampleOffersFor(request, now = new Date()) {
  if (request.displayCurrency !== 'NGN') return [];
  const journeys = journeysFor(request);
  if (!journeys.every((journey) => isSampleRoute(journey.origin, journey.destination) && journey.date)) return [];
  const expiresAtUtc = addMinutesIso(now.toISOString().replace(/\.\d{3}Z$/, 'Z'), 120);
  const passengers = { adults: request.adults ?? request.passengers, children: request.children ?? 0, infants: request.infants ?? 0 };
  const offers = [];
  for (let timeIndex = 0; timeIndex < DEPARTURE_TIMES.length; timeIndex += 1) {
    for (let carrierIndex = 0; carrierIndex < CARRIERS.length; carrierIndex += 1) {
      const built = journeys.map((journey) => journeySegments(journey.origin, journey.destination, journey.date, timeIndex, carrierIndex));
      for (const fareType of FARE_TYPES) {
        const perPerson = journeys.reduce((sum, journey) => sum + Math.round(baseNaira(journey.origin, journey.destination) * fareType.multiplier), 0);
        const amount = totalNaira(perPerson, passengers, request.cabin);
        const id = `SAMPLE-${journeys.map((j) => `${j.origin}${j.destination}${j.date.replace(/-/g, '')}`).join('-')}-${timeIndex}${carrierIndex}-${fareType.id}-${request.cabin}`;
        const offer = {
          id,
          supplierPrice: money(kobo(amount), 'NGN'),
          displayPrice: money(kobo(amount), 'NGN'),
          expiresAtUtc,
          segments: built[0],
          journeys: built,
          fare: { ...fareType.fare },
          identityDocumentRequirement: 'not_required',
          sample: { fareLabel: fareType.label, carrierName: CARRIERS[carrierIndex].name },
        };
        if (built.length > 1) offer.returnSegments = built[1];
        offers.push(offer);
      }
    }
  }
  return offers;
}

// The supplier-style object that runFlightSearch expects. Labelled as the sample source, never as live.
export const sampleFlightSupplier = Object.freeze({
  name: 'sample-flights',
  mode: 'mock',
  capabilities: { holds: false },
  async search(request) {
    return sampleOffersFor(request);
  },
});

// Runs a validated search through the sample source. The same pipeline as a live search, so the results, filters and
// the empty and error states behave the same way.
export function searchSampleFlights(input, today = todayInLagos()) {
  return runFlightSearch(input, today, sampleFlightSupplier);
}

// The sample quote for a chosen offer. It is a price only: it holds no seat and cannot be booked.
export function sampleQuoteFor(search, offerId) {
  const request = requestFromInput(search);
  const offer = sampleOffersFor(request).find((item) => item.id === offerId);
  if (!offer) return null;
  return {
    id: `SAMPLE-FQ-${offer.id}`.slice(0, 120),
    productType: 'flight',
    status: 'sample',
    isSample: true,
    expiresAtUtc: offer.expiresAtUtc,
    currency: 'NGN',
    amountMinor: offer.displayPrice.amountMinor,
    breakdown: {
      lines: [
        {
          label: `${offer.sample.fareLabel} fare, ${offer.sample.carrierName}`,
          amountMinor: offer.displayPrice.amountMinor,
          value: formatMoney({ amountMinor: offer.displayPrice.amountMinor, currency: 'NGN' }),
        },
      ],
    },
    itinerary: offer.journeys,
    fare: offer.fare,
    source: { name: 'sample-flights', mode: 'mock' },
  };
}

// Maps the journey input the search form keeps to the request shape the supplier sees.
export function requestFromInput(input) {
  const passengers = input.passengers ?? {};
  const base = {
    adults: passengers.adults ?? 1,
    children: passengers.children ?? 0,
    infants: passengers.infants ?? 0,
    passengers: (passengers.adults ?? 1) + (passengers.children ?? 0),
    cabin: input.cabin ?? 'economy',
    displayCurrency: input.displayCurrency ?? 'NGN',
  };
  if (input.tripType === 'multi_city') {
    const legs = (input.legs ?? []).map((leg) => ({ origin: leg.origin, destination: leg.destination, departureDate: leg.departureDate ?? leg.date }));
    return { ...base, origin: legs[0]?.origin, destination: legs[0]?.destination, departureDate: legs[0]?.departureDate, legs };
  }
  return {
    ...base,
    origin: input.origin,
    destination: input.destination,
    departureDate: input.departureDate,
    ...(input.tripType === 'round_trip' ? { returnDate: input.returnDate } : {}),
  };
}

// Sample airports for the airport picker when no airport service is connected. Only the eight airports used by the
// sample routes are listed, and the page labels them as sample. Shapes match the airport search and lookup answers.
const SAMPLE_AIRPORTS = [
  { iata: 'LOS', icao: 'DNMM', name: 'Murtala Muhammed International Airport', municipality: 'Lagos', country: { code: 'NG', name: 'Nigeria' }, timeZone: 'Africa/Lagos', latitude: 6.5774, longitude: 3.3212, type: 'large_airport' },
  { iata: 'ABV', icao: 'DNAA', name: 'Nnamdi Azikiwe International Airport', municipality: 'Abuja', country: { code: 'NG', name: 'Nigeria' }, timeZone: 'Africa/Lagos', latitude: 9.0068, longitude: 7.2632, type: 'large_airport' },
  { iata: 'ACC', icao: 'DGAA', name: 'Kotoka International Airport', municipality: 'Accra', country: { code: 'GH', name: 'Ghana' }, timeZone: 'Africa/Accra', latitude: 5.6052, longitude: -0.1668, type: 'large_airport' },
  { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow Airport', municipality: 'London', country: { code: 'GB', name: 'United Kingdom' }, timeZone: 'Europe/London', latitude: 51.47, longitude: -0.4543, type: 'large_airport' },
  { iata: 'CDG', icao: 'LFPG', name: 'Charles de Gaulle Airport', municipality: 'Paris', country: { code: 'FR', name: 'France' }, timeZone: 'Europe/Paris', latitude: 49.0097, longitude: 2.5479, type: 'large_airport' },
  { iata: 'IST', icao: 'LTFM', name: 'Istanbul Airport', municipality: 'Istanbul', country: { code: 'TR', name: 'Turkey' }, timeZone: 'Europe/Istanbul', latitude: 41.2753, longitude: 28.7519, type: 'large_airport' },
  { iata: 'DXB', icao: 'OMDB', name: 'Dubai International Airport', municipality: 'Dubai', country: { code: 'AE', name: 'United Arab Emirates' }, timeZone: 'Asia/Dubai', latitude: 25.2532, longitude: 55.3657, type: 'large_airport' },
  { iata: 'JFK', icao: 'KJFK', name: 'John F. Kennedy International Airport', municipality: 'New York', country: { code: 'US', name: 'United States' }, timeZone: 'America/New_York', latitude: 40.6413, longitude: -73.7781, type: 'large_airport' },
];

function airportMatches(airport, words) {
  const haystack = [airport.iata, airport.icao, airport.name, airport.municipality, airport.country.code, airport.country.name]
    .join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// The sample airport search answer. An empty query gives no results, as the live search does.
export function searchSampleAirports(query, limit = 20) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length === 0 ? [] : SAMPLE_AIRPORTS.filter((airport) => airportMatches(airport, words));
  const results = matches.slice(0, limit).map((airport) => ({ ...airport, commercial: true, score: 100 }));
  return {
    status: 'ok',
    source: 'sample',
    query: String(query ?? ''),
    total: matches.length,
    shown: results.length,
    truncated: matches.length > results.length,
    results,
  };
}

// The sample lookup answer for a list of codes. Codes that are not sample airports are left out.
export function lookupSampleAirports(codes = []) {
  const wanted = new Set(codes.map((code) => String(code).toUpperCase()));
  return { status: 'ok', source: 'sample', airports: SAMPLE_AIRPORTS.filter((airport) => wanted.has(airport.iata)).map((airport) => ({ ...airport, commercial: true })) };
}
