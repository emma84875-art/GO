// Development catalogue of fixture hotels. Every property, room and rate here is FIXTURE data: the names are invented, the
// rates are not from any supplier, the room counts are GO's own development inventory, and nothing can be booked with a
// live supplier. Offers carry isFixture: true, and every result that reaches a customer says so.
// The room counts must match supabase/migrations/20261217000200_hotel_bookings.sql (the integration test checks this).

import type { CurrencyCode } from '../../core/src/money.ts';
import { priceStay, type PriceLine, type RoomType } from './pricing.ts';

export interface FixtureRoom extends RoomType {
  description: string;
  capacityRooms: number; // development inventory: rooms of this type that can be held on any one night
}

export interface Property {
  id: string;
  name: string;
  city: string;
  countryCode: string;
  currency: CurrencyCode;
  starRating: number;
  description: string;
  checkInTime: string;
  checkOutTime: string;
  amenities: readonly string[];
  cancellation: string;
  rooms: readonly FixtureRoom[];
  isFixture: true;
}

export const FIXTURE_CANCELLATION = 'Cancel at no cost before payment. No payment is taken in this build, so nothing is refunded.';

export const FIXTURE_DESTINATIONS: readonly { id: string; label: string; city: string; countryCode: string }[] = [
  { id: 'lagos', label: 'Lagos, Nigeria', city: 'Lagos', countryCode: 'NG' },
  { id: 'london', label: 'London, United Kingdom', city: 'London', countryCode: 'GB' },
];

export const FIXTURE_PROPERTIES: readonly Property[] = [
  {
    id: 'fixture_lagos_marina',
    name: 'Fixture Lagos Marina Hotel',
    city: 'Lagos',
    countryCode: 'NG',
    currency: 'NGN',
    starRating: 4,
    description: 'A waterfront hotel with a pool, a restaurant and meeting rooms. Invented for development.',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    amenities: ['Pool', 'Restaurant', 'Airport transfer', 'Free Wi-Fi', 'Gym'],
    cancellation: FIXTURE_CANCELLATION,
    isFixture: true,
    rooms: [
      {
        id: 'standard_double', name: 'Standard double', description: 'One queen bed, city view.',
        nightlyRateMinor: 8_500_000, childNightlyRateMinor: 1_500_000, capacityRooms: 3,
        occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 },
      },
      {
        id: 'family_room', name: 'Family room', description: 'Two rooms with a shared lounge, suited to families.',
        nightlyRateMinor: 13_000_000, childNightlyRateMinor: 2_000_000, capacityRooms: 2,
        occupancy: { minAdults: 2, maxAdults: 2, maxChildren: 2, maxOccupancy: 4, childMaxAge: 11 },
      },
    ],
  },
  {
    id: 'fixture_london_river',
    name: 'Fixture London River Hotel',
    city: 'London',
    countryCode: 'GB',
    currency: 'GBP',
    starRating: 3,
    description: 'A small riverside hotel near the centre. Invented for development.',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    amenities: ['Free Wi-Fi', 'Breakfast room', 'Luggage store'],
    cancellation: FIXTURE_CANCELLATION,
    isFixture: true,
    rooms: [
      {
        id: 'classic_double', name: 'Classic double', description: 'One double bed, compact and quiet.',
        nightlyRateMinor: 14_000, childNightlyRateMinor: 0, capacityRooms: 2,
        occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 },
      },
    ],
  },
];

export function findProperty(propertyId: string): Property | undefined {
  return FIXTURE_PROPERTIES.find((item) => item.id === propertyId);
}

export function findRoom(propertyId: string, roomTypeId: string): FixtureRoom | undefined {
  return findProperty(propertyId)?.rooms.find((item) => item.id === roomTypeId);
}

export function propertiesIn(destinationId: string): readonly Property[] {
  const destination = FIXTURE_DESTINATIONS.find((item) => item.id === destinationId);
  if (!destination) return [];
  return FIXTURE_PROPERTIES.filter((item) => item.city === destination.city && item.countryCode === destination.countryCode);
}

export interface HotelOffer {
  id: string;
  source: 'fixture';
  isFixture: true;
  propertyId: string;
  propertyName: string;
  roomTypeId: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  rooms: number;
  adults: number;
  childAges: number[];
  currency: CurrencyCode;
  totalMinor: number;
  lines: PriceLine[];
}

export interface StayInput {
  checkIn: string;
  checkOut: string;
  rooms?: number; // defaults to one room
  adults: number;
  childAges: number[];
}

// Builds the fixture offer for one property, room and stay, priced here, never by the browser. Returns null when the
// room does not exist or the stay cannot be priced for it (dates, occupancy or rate).
export function fixtureOffer(propertyId: string, roomTypeId: string, stay: StayInput): HotelOffer | null {
  const property = findProperty(propertyId);
  const room = findRoom(propertyId, roomTypeId);
  if (!property || !room) return null;
  const rooms = stay.rooms ?? 1;
  const priced = priceStay({ room, currency: property.currency, ...stay, rooms });
  if (!priced.ok) return null;
  const childAges = [...stay.childAges];
  const childPart = childAges.length > 0 ? childAges.join('-') : '0';
  return {
    id: `fixture_${property.id}_${room.id}_${stay.checkIn}_${stay.checkOut}_r${rooms}_a${stay.adults}_c${childPart}`,
    source: 'fixture',
    isFixture: true,
    propertyId: property.id,
    propertyName: property.name,
    roomTypeId: room.id,
    roomName: room.name,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    nights: priced.nights,
    rooms: priced.rooms,
    adults: stay.adults,
    childAges,
    currency: priced.currency,
    totalMinor: priced.totalMinor,
    lines: priced.lines,
  };
}

// Whether a destination id is one of the fixture destinations. The server uses this; the browser never loads the catalogue.
export function isKnownDestination(destinationId: string): boolean {
  return FIXTURE_DESTINATIONS.some((item) => item.id === destinationId);
}
