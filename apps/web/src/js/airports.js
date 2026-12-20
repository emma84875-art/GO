// Airport data for the page. There is no airport list in the browser: every name, municipality and code comes from the GO
// API's published catalogue (/api/airports/search and /api/airports/lookup). A code the page has not been told about is
// shown as the bare code, never as an invented city.

import { api } from './api.js';

const known = new Map();

// Keeps the airports the API returned, so labels can be drawn synchronously afterwards.
export function rememberAirports(airports) {
  for (const airport of airports ?? []) {
    if (airport && typeof airport.iata === 'string') known.set(airport.iata, airport);
  }
}

// "Paris Roissy-en-France (CDG)": the municipality when the catalogue has one, otherwise the airport name.
export function airportTitle(airport) {
  return `${airport.municipality ?? airport.name} (${airport.iata})`;
}

export function airportLabel(iata) {
  const airport = known.get(iata);
  return airport ? airportTitle(airport) : iata;
}

// Loads labels for codes the page does not know yet. A failed lookup leaves the bare codes in place.
export async function loadAirportLabels(codes) {
  const missing = [...new Set(codes.filter((code) => /^[A-Z]{3}$/.test(code) && !known.has(code)))];
  if (missing.length === 0) return;
  try {
    const answer = await api.lookupAirports(missing);
    rememberAirports(answer.airports);
  } catch {
    // Keep the codes. The page never shows an airport it could not look up.
  }
}

export function searchAirports(query) {
  return api.searchAirports(query);
}
