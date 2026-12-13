// Hotel search results built from the development fixture catalogue and the availability the database reports. Server
// only: this module imports the catalogue, so the browser never loads it. Input parsing and result shapes live in input.ts,
// which this module re-exports.

import { propertiesIn, fixtureOffer, type HotelOffer, type Property, type FixtureRoom } from './catalogue.ts';
import { isStayAllowed } from './stay-rules.ts';
import type { HotelSearchInput, PropertyResult, RoomResult } from './input.ts';

export * from './input.ts';

// availability: remaining rooms of a room type for the whole stay (the lowest count on any night), keyed by
// `${propertyId}|${roomTypeId}`. A missing key counts as no rooms.
export function buildPropertyResult(
  property: Property,
  input: Pick<HotelSearchInput, 'checkIn' | 'checkOut' | 'rooms' | 'adults' | 'childAges'>,
  availability: ReadonlyMap<string, number>,
): PropertyResult | null {
  const fitting: RoomResult[] = [];
  for (const room of property.rooms as readonly FixtureRoom[]) {
    if (!isStayAllowed(room.occupancy, input.rooms, input.adults, input.childAges)) continue;
    const offer: HotelOffer | null = fixtureOffer(property.id, room.id, input);
    if (offer === null) continue;
    const remaining = availability.get(`${property.id}|${room.id}`) ?? 0;
    const available = remaining >= input.rooms;
    fitting.push({
      roomTypeId: room.id,
      roomName: room.name,
      description: room.description,
      offerId: offer.id,
      available,
      remainingRooms: Math.max(0, remaining),
      nights: offer.nights,
      rooms: offer.rooms,
      totalMinor: offer.totalMinor,
      currency: offer.currency,
      lines: offer.lines,
      reason: available ? 'available' : 'sold_out',
    });
  }
  if (fitting.length === 0) return null;
  const bookable = fitting.filter((room) => room.available).map((room) => room.totalMinor);
  return {
    propertyId: property.id,
    name: property.name,
    city: property.city,
    countryCode: property.countryCode,
    starRating: property.starRating,
    description: property.description,
    checkInTime: property.checkInTime,
    checkOutTime: property.checkOutTime,
    amenities: property.amenities,
    cancellation: property.cancellation,
    currency: property.currency,
    fromTotalMinor: bookable.length > 0 ? Math.min(...bookable) : null,
    rooms: fitting,
    isFixture: true,
  };
}

// Every property in the destination that has at least one room fitting the group. Properties with no fitting room are
// left out, and the caller says so in plain words.
export function buildSearchResults(
  input: HotelSearchInput,
  availability: ReadonlyMap<string, number>,
): PropertyResult[] {
  const results: PropertyResult[] = [];
  for (const property of propertiesIn(input.destinationId)) {
    const result = buildPropertyResult(property, input, availability);
    if (result !== null) results.push(result);
  }
  return results;
}

