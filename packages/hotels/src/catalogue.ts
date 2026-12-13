// Development catalogue of fixture hotels. Every property and offer here is FIXTURE data: the names are invented, the
// rates are not from any supplier, and nothing can be booked with a live supplier. Offers carry isFixture: true and
// the search results must label them as development data.

import type { CurrencyCode } from '../../core/src/money.ts';
import { priceStay, type PriceLine, type RoomType } from './pricing.ts';

export interface Property {
  id: string;
  name: string;
  city: string;
  countryCode: string;
  currency: CurrencyCode;
  rooms: RoomType[];
  isFixture: true;
}

export const FIXTURE_PROPERTIES: readonly Property[] = [
  {
    id: 'fixture_lagos_marina',
    name: 'Fixture Lagos Marina Hotel',
    city: 'Lagos',
    countryCode: 'NG',
    currency: 'NGN',
    isFixture: true,
    rooms: [
      { id: 'standard_double', name: 'Standard double', nightlyRateMinor: 8_500_000, childNightlyRateMinor: 1_500_000,
        occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 } },
      { id: 'family_room', name: 'Family room', nightlyRateMinor: 13_000_000, childNightlyRateMinor: 2_000_000,
        occupancy: { minAdults: 2, maxAdults: 2, maxChildren: 2, maxOccupancy: 4, childMaxAge: 11 } },
    ],
  },
  {
    id: 'fixture_london_river',
    name: 'Fixture London River Hotel',
    city: 'London',
    countryCode: 'GB',
    currency: 'GBP',
    isFixture: true,
    rooms: [
      { id: 'classic_double', name: 'Classic double', nightlyRateMinor: 14_000, childNightlyRateMinor: 0,
        occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 } },
    ],
  },
];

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
  adults: number;
  childAges: number[];
  currency: CurrencyCode;
  totalMinor: number;
  lines: PriceLine[];
}

// Builds the fixture offer for one property, room and stay. Returns null when the stay cannot be priced.
export function fixtureOffer(
  propertyId: string,
  roomTypeId: string,
  stay: { checkIn: string; checkOut: string; adults: number; childAges: number[] },
): HotelOffer | null {
  const property = FIXTURE_PROPERTIES.find((item) => item.id === propertyId);
  const room = property?.rooms.find((item) => item.id === roomTypeId);
  if (!property || !room) return null;
  const priced = priceStay({ room, currency: property.currency, ...stay });
  if (!priced.ok) return null;
  const childAges = [...stay.childAges];
  const childPart = childAges.length > 0 ? `c${childAges.join('-')}` : 'c0';
  return {
    id: `fixture_${property.id}_${room.id}_${stay.checkIn}_${stay.checkOut}_a${stay.adults}_${childPart}`,
    source: 'fixture',
    isFixture: true,
    propertyId: property.id,
    propertyName: property.name,
    roomTypeId: room.id,
    roomName: room.name,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    nights: priced.nights,
    adults: stay.adults,
    childAges,
    currency: priced.currency,
    totalMinor: priced.totalMinor,
    lines: priced.lines,
  };
}
