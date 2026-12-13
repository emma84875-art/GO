// Flight product rules for the offer snapshot body. The envelope (currency, amount, expiry, fixture flag) is checked by
// offer-snapshot.ts. This module checks only what a flight offer must contain to be quoted: its identity, its trip type,
// its cabin and its journeys with valid airports, times and carriers. It never accepts supplier order, booking or ticket
// fields; those are refused at envelope level for every product.

import type { SnapshotIssue } from './offer-snapshot.ts';

export const FLIGHT_CABINS = ['economy', 'premium_economy', 'business', 'first'] as const;
export const FLIGHT_TRIP_TYPES = ['one_way', 'round_trip', 'multi_city'] as const;

const MAX_JOURNEYS = 6;
const MAX_SEGMENTS_PER_JOURNEY = 8;
const AIRPORT = /^[A-Z]{3}$/;
const CARRIER = /^[A-Z0-9]{2}$/;
// A flight designator: the carrier code followed by the number (for example MK110). Digits only is not a designator.
const FLIGHT_NUMBER = /^[A-Z0-9]{1,8}$/;

type Segment = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function segmentIssues(segment: unknown, path: string): SnapshotIssue[] {
  if (!isObject(segment)) return [{ code: 'invalid_product_body', path }];
  const s = segment as Segment;
  const issues: SnapshotIssue[] = [];
  const bad = (field: string) => issues.push({ code: 'invalid_product_body', path: `${path}.${field}` });
  if (typeof s.origin !== 'string' || !AIRPORT.test(s.origin)) bad('origin');
  if (typeof s.destination !== 'string' || !AIRPORT.test(s.destination)) bad('destination');
  if (typeof s.carrier !== 'string' || !CARRIER.test(s.carrier)) bad('carrier');
  if (typeof s.flightNumber !== 'string' || !FLIGHT_NUMBER.test(s.flightNumber)) bad('flightNumber');
  if (typeof s.departureTimeZone !== 'string' || s.departureTimeZone.length === 0 || s.departureTimeZone.length > 64) bad('departureTimeZone');
  if (typeof s.arrivalTimeZone !== 'string' || s.arrivalTimeZone.length === 0 || s.arrivalTimeZone.length > 64) bad('arrivalTimeZone');
  const departs = typeof s.departureUtc === 'string' ? Date.parse(s.departureUtc) : Number.NaN;
  const arrives = typeof s.arrivalUtc === 'string' ? Date.parse(s.arrivalUtc) : Number.NaN;
  if (Number.isNaN(departs)) bad('departureUtc');
  if (Number.isNaN(arrives)) bad('arrivalUtc');
  if (!Number.isNaN(departs) && !Number.isNaN(arrives) && arrives <= departs) bad('arrivalUtc');
  return issues;
}

// Returns the issues in a flight product body. An empty list means the body is a quotable flight offer.
export function flightProductIssues(product: Record<string, unknown>): SnapshotIssue[] {
  const issues: SnapshotIssue[] = [];
  const bad = (field: string) => issues.push({ code: 'invalid_product_body', path: `product.${field}` });

  if (typeof product.offerId !== 'string' || product.offerId.length === 0 || product.offerId.length > 200) bad('offerId');
  if (!FLIGHT_CABINS.includes(product.cabin as (typeof FLIGHT_CABINS)[number])) bad('cabin');
  if (!FLIGHT_TRIP_TYPES.includes(product.tripType as (typeof FLIGHT_TRIP_TYPES)[number])) bad('tripType');

  const journeys = product.journeys;
  if (!Array.isArray(journeys) || journeys.length === 0 || journeys.length > MAX_JOURNEYS) {
    bad('journeys');
    return issues;
  }
  journeys.forEach((journey, index) => {
    if (!Array.isArray(journey) || journey.length === 0 || journey.length > MAX_SEGMENTS_PER_JOURNEY) {
      bad(`journeys[${index}]`);
      return;
    }
    journey.forEach((segment, segmentIndex) => {
      issues.push(...segmentIssues(segment, `product.journeys[${index}][${segmentIndex}]`));
    });
  });

  // The number of journeys must match the trip type: one for one-way, two for return, two or more for multi-city.
  if (product.tripType === 'one_way' && journeys.length !== 1) bad('journeys');
  if (product.tripType === 'round_trip' && journeys.length !== 2) bad('journeys');
  if (product.tripType === 'multi_city' && journeys.length < 2) bad('journeys');

  return issues;
}
