// Sample hotel and car rental inventory for the development build. It answers the same calls as api-client.js (the same method
// names and the same response shapes) when no API is configured and config.SAMPLE_INVENTORY is true.
//
// Every property, room, branch, vehicle, rate and rule here is simulated. Nothing is booked. Booking and cancellation always
// refuse with an ApiError, and no reference of any kind is made. Quotes are sample prices: no room or vehicle is held.
//
// The rules come from the vendored server modules (packages/hotels and packages/car-rentals), so validation, filters, sorts,
// occupancy and driver rules match the API. Money is integer minor units (kobo for NGN, the display currency). The records
// are deterministic: no random numbers, and no clock in the data. The clock is read only to check that a date is not past.

import { ApiError } from './api-client.js';
import { todayInLagos } from './lagos-date.js';
import { childAgesFromQuery, parseHotelSearch, parseStay } from '../vendor/packages/hotels/src/input.js';
import { isStayAllowed } from '../vendor/packages/hotels/src/stay-rules.js';
import { addIsoDays, nightsBetween } from '../vendor/packages/hotels/src/nights.js';
import {
  HOTEL_SORTS,
  amenitiesIn,
  filterHotelResults,
  minorPerMajor,
  sortHotelResults,
} from '../vendor/packages/hotels/src/results.js';
import {
  CAR_SORTS,
  TRANSMISSIONS,
  buildCarResults,
  filterCarResults,
  parseCarSearch,
  sortCarResults,
} from '../vendor/packages/car-rentals/src/search.js';
import { priceRental } from '../vendor/packages/car-rentals/src/pricing.js';
import {
  VEHICLE_CLASSES,
  driverFacts,
  driversErrors,
  rentalHours,
} from '../vendor/packages/car-rentals/src/rental-rules.js';

export const SAMPLE_NOTICE = 'Sample inventory for development. Rooms, vehicles and prices here are simulated, not live. Nothing is booked.';
export const BOOKING_UNAVAILABLE = 'Booking is not available in this build. No booking has been made.';

const SOURCE = 'sample';
const CURRENCY = 'NGN';
const PROVIDER_ID = 'sample_provider';

// ---- Helpers ------------------------------------------------------------------------------------------------------------

function hash(text) {
  let value = 2166136261;
  for (const character of text) {
    value ^= character.charCodeAt(0);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return value;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalise(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function wholeNumber(value) {
  return /^\d{1,3}$/.test(String(value ?? '')) ? Number(value) : Number.NaN;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function invalid(errors) {
  return new ApiError(422, 'invalid', 'Please check the details you entered.', errors);
}

function notFound(message = 'We could not find that.') {
  return new ApiError(404, 'not_found', message);
}

function bookingUnavailable() {
  return new ApiError(501, 'booking_unavailable', BOOKING_UNAVAILABLE);
}

// ---- Hotels: destinations, properties and rooms ---------------------------------------------------------------------------

export const HOTEL_DESTINATIONS = Object.freeze([
  { id: 'lagos', label: 'Lagos, Nigeria', city: 'Lagos', countryCode: 'NG' },
  { id: 'london', label: 'London, United Kingdom', city: 'London', countryCode: 'GB' },
  { id: 'dubai', label: 'Dubai, United Arab Emirates', city: 'Dubai', countryCode: 'AE' },
  { id: 'new_york', label: 'New York, United States', city: 'New York', countryCode: 'US' },
]);

// Occupancy rules use the same fields as packages/hotels (occupancy.ts). Rates and levies are NGN kobo per night.
export const HOTEL_PROPERTIES = Object.freeze([
  {
    id: 'lagos_marina_hotel', destinationId: 'lagos', name: 'Marina Waterfront Hotel', city: 'Lagos', countryCode: 'NG', starRating: 5,
    description: 'A waterfront hotel on Lagos Island with a rooftop pool and views across the lagoon.',
    checkInTime: '14:00', checkOutTime: '12:00',
    amenities: ['Wi-Fi', 'Pool', 'Breakfast', 'Airport transfer', 'Gym', 'Restaurant', 'Air conditioning', 'Parking'],
    cancellation: 'Free cancellation until 48 hours before check-in.',
    levyPerRoomNightMinor: 1500000,
    rooms: [
      { id: 'classic_double', name: 'Classic double', description: 'A calm double room with a window over the lagoon.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 9500000, childNightlyRateMinor: 1500000, capacityRooms: 3 },
      { id: 'executive_suite', name: 'Executive suite', description: 'A separate lounge area and a bath.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 16500000, childNightlyRateMinor: 0, capacityRooms: 2 },
      { id: 'family_room', name: 'Family room', description: 'Two bedrooms for up to four guests.', occupancy: { minAdults: 1, maxAdults: 3, maxChildren: 2, maxOccupancy: 4, childMaxAge: 12 }, nightlyRateMinor: 21000000, childNightlyRateMinor: 1800000, capacityRooms: 2 },
    ],
  },
  {
    id: 'lekki_garden_lodge', destinationId: 'lagos', name: 'Lekki Garden Lodge', city: 'Lagos', countryCode: 'NG', starRating: 3,
    description: 'A quiet lodge with a garden courtyard, a short drive from the Lekki business district.',
    checkInTime: '13:00', checkOutTime: '11:00',
    amenities: ['Wi-Fi', 'Breakfast', 'Parking', 'Air conditioning'],
    cancellation: 'Free cancellation until 24 hours before check-in.',
    levyPerRoomNightMinor: 500000,
    rooms: [
      { id: 'single_room', name: 'Single room', description: 'A single bed and a writing desk.', occupancy: { minAdults: 1, maxAdults: 1, maxChildren: 0, maxOccupancy: 1 }, nightlyRateMinor: 4200000, childNightlyRateMinor: 0, capacityRooms: 4 },
      { id: 'double_room', name: 'Double room', description: 'A double bed, with space for a child in a sofa bed.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 5800000, childNightlyRateMinor: 1000000, capacityRooms: 4 },
    ],
  },
  {
    id: 'thames_court_hotel', destinationId: 'london', name: 'Thames Court Hotel', city: 'London', countryCode: 'GB', starRating: 4,
    description: 'A townhouse hotel near the river, with a restaurant and a small gym.',
    checkInTime: '15:00', checkOutTime: '11:00',
    amenities: ['Wi-Fi', 'Restaurant', 'Gym', 'Air conditioning', 'Business centre'],
    cancellation: 'Non-refundable rate. Changes are not possible.',
    levyPerRoomNightMinor: 2000000,
    rooms: [
      { id: 'superior_double', name: 'Superior double', description: 'A double room with a river-facing window.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 28000000, childNightlyRateMinor: 2500000, capacityRooms: 2 },
      { id: 'family_room', name: 'Family room', description: 'Two adults and two children in one room.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 2, maxOccupancy: 4, childMaxAge: 12 }, nightlyRateMinor: 36000000, childNightlyRateMinor: 3000000, capacityRooms: 1 },
    ],
  },
  {
    id: 'borough_studio_rooms', destinationId: 'london', name: 'Borough Studio Rooms', city: 'London', countryCode: 'GB', starRating: 3,
    description: 'Compact studio and twin rooms close to a market street.',
    checkInTime: '15:00', checkOutTime: '10:00',
    amenities: ['Wi-Fi', 'Breakfast', 'Accessible rooms'],
    cancellation: 'Free cancellation until 24 hours before check-in.',
    levyPerRoomNightMinor: 1000000,
    rooms: [
      { id: 'studio_room', name: 'Studio room', description: 'A studio with a kitchenette.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 19500000, childNightlyRateMinor: 0, capacityRooms: 3 },
      { id: 'twin_room', name: 'Twin room', description: 'Two single beds.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 17000000, childNightlyRateMinor: 0, capacityRooms: 2 },
    ],
  },
  {
    id: 'harbour_palm_resort', destinationId: 'dubai', name: 'Harbour Palm Resort', city: 'Dubai', countryCode: 'AE', starRating: 5,
    description: 'A beachfront resort with a family area and a spa.',
    checkInTime: '15:00', checkOutTime: '12:00',
    amenities: ['Pool', 'Beach access', 'Spa', 'Restaurant', 'Kids club', 'Wi-Fi', 'Airport transfer', 'Gym'],
    cancellation: 'Free cancellation until 72 hours before check-in.',
    levyPerRoomNightMinor: 3000000,
    rooms: [
      { id: 'sea_view_room', name: 'Sea-view room', description: 'A room with a balcony over the sea.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 64000000, childNightlyRateMinor: 4000000, capacityRooms: 4 },
      { id: 'two_bedroom_suite', name: 'Two-bedroom suite', description: 'Two bedrooms and a living room for a family.', occupancy: { minAdults: 1, maxAdults: 4, maxChildren: 2, maxOccupancy: 5, childMaxAge: 11 }, nightlyRateMinor: 98000000, childNightlyRateMinor: 5000000, capacityRooms: 2 },
    ],
  },
  {
    id: 'desert_gate_hotel', destinationId: 'dubai', name: 'Desert Gate Hotel', city: 'Dubai', countryCode: 'AE', starRating: 4,
    description: 'A hotel with a large pool, close to the city centre.',
    checkInTime: '14:00', checkOutTime: '12:00',
    amenities: ['Pool', 'Wi-Fi', 'Parking', 'Restaurant'],
    cancellation: 'Non-refundable rate. Changes are not possible.',
    levyPerRoomNightMinor: 2500000,
    rooms: [
      { id: 'standard_room', name: 'Standard room', description: 'A standard room for two adults.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 34000000, childNightlyRateMinor: 0, capacityRooms: 5 },
      { id: 'family_room', name: 'Family room', description: 'Space for three adults or two adults and two children.', occupancy: { minAdults: 1, maxAdults: 3, maxChildren: 2, maxOccupancy: 4, childMaxAge: 11 }, nightlyRateMinor: 46000000, childNightlyRateMinor: 3500000, capacityRooms: 2 },
    ],
  },
  {
    id: 'midtown_loft_hotel', destinationId: 'new_york', name: 'Midtown Loft Hotel', city: 'New York', countryCode: 'US', starRating: 4,
    description: 'A loft-style hotel in Midtown with a business centre and a gym.',
    checkInTime: '15:00', checkOutTime: '11:00',
    amenities: ['Wi-Fi', 'Gym', 'Business centre', 'Restaurant', 'Air conditioning', 'Parking'],
    cancellation: 'Free cancellation until 24 hours before check-in.',
    levyPerRoomNightMinor: 4000000,
    rooms: [
      { id: 'king_room', name: 'King room', description: 'A king bed and a city view.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 72000000, childNightlyRateMinor: 0, capacityRooms: 3 },
      { id: 'queen_room', name: 'Queen room', description: 'A queen bed, with space for a child.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 61000000, childNightlyRateMinor: 4500000, capacityRooms: 3 },
    ],
  },
  {
    id: 'harbour_view_hotel', destinationId: 'new_york', name: 'Harbour View Hotel', city: 'New York', countryCode: 'US', starRating: 3,
    description: 'A small hotel near the harbour, welcoming pets on request.',
    checkInTime: '16:00', checkOutTime: '11:00',
    amenities: ['Wi-Fi', 'Breakfast', 'Pet friendly', 'Parking'],
    cancellation: 'Free cancellation until 48 hours before check-in.',
    levyPerRoomNightMinor: 3500000,
    rooms: [
      { id: 'double_room', name: 'Double room', description: 'A double room with a child bed on request.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 }, nightlyRateMinor: 48000000, childNightlyRateMinor: 3000000, capacityRooms: 4 },
      { id: 'suite', name: 'Suite', description: 'A sitting room and a bedroom.', occupancy: { minAdults: 1, maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }, nightlyRateMinor: 83000000, childNightlyRateMinor: 0, capacityRooms: 1 },
    ],
  },
]);

// Rooms left for a whole stay: the lowest free count on any night. Deterministic per property, room and night.
function remainingRooms(property, room, checkIn, checkOut) {
  const nights = nightsBetween(checkIn, checkOut) ?? 0;
  let lowest = room.capacityRooms;
  for (let index = 0; index < nights; index += 1) {
    const night = addIsoDays(checkIn, index);
    // Most nights keep at least one room free. About one night in nine is sold out, so the sold-out state still shows.
    const h = hash(`${property.id}|${room.id}|${night}`);
    const occupied = h % 9 === 0 ? room.capacityRooms : h % Math.max(1, room.capacityRooms);
    lowest = Math.min(lowest, Math.max(0, room.capacityRooms - occupied));
  }
  return lowest;
}

// The price of a room for a stay, in integer minor units, with each line the customer sees.
export function hotelRoomPrice(property, room, stay) {
  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  if (nights === null) throw new RangeError('A stay needs valid dates.');
  const children = stay.childAges.length;
  const roomMinor = room.nightlyRateMinor * nights * stay.rooms;
  const childMinor = room.childNightlyRateMinor * nights * children;
  const levyMinor = property.levyPerRoomNightMinor * nights * stay.rooms;
  const totalMinor = roomMinor + childMinor + levyMinor;
  if (![roomMinor, childMinor, levyMinor, totalMinor].every(Number.isSafeInteger)) throw new RangeError('The price is out of range.');
  const nightWord = plural(nights, 'night', 'nights');
  const lines = [{
    label: `${room.name}, ${stay.rooms > 1 ? `${plural(stay.rooms, 'room', 'rooms')}, ` : ''}${nightWord}`,
    amountMinor: roomMinor,
  }];
  if (children > 0 && childMinor > 0) lines.push({ label: `Children, ${children} × ${nightWord}`, amountMinor: childMinor });
  lines.push({ label: `Local levy, ${plural(stay.rooms, 'room', 'rooms')}, ${nightWord}`, amountMinor: levyMinor });
  return { nights, totalMinor, lines };
}

// A property as the search and property endpoints return it, or null when no room fits the group.
function propertyResult(property, stay) {
  const rooms = [];
  for (const room of property.rooms) {
    if (!isStayAllowed(room.occupancy, stay.rooms, stay.adults, stay.childAges)) continue;
    const remaining = remainingRooms(property, room, stay.checkIn, stay.checkOut);
    const available = remaining >= stay.rooms;
    const price = hotelRoomPrice(property, room, stay);
    rooms.push({
      roomTypeId: room.id,
      roomName: room.name,
      description: room.description,
      offerId: `${property.id}:${room.id}:${stay.checkIn}:${stay.checkOut}:${stay.rooms}:${stay.adults}:${stay.childAges.length}`,
      available,
      remainingRooms: remaining,
      nights: price.nights,
      rooms: stay.rooms,
      totalMinor: price.totalMinor,
      currency: CURRENCY,
      lines: price.lines,
      reason: available ? 'available' : 'sold_out',
    });
  }
  if (rooms.length === 0) return null;
  const bookable = rooms.filter((room) => room.available).map((room) => room.totalMinor);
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
    currency: CURRENCY,
    fromTotalMinor: bookable.length > 0 ? Math.min(...bookable) : null,
    rooms,
    isFixture: true,
  };
}

// The stay from URL-style query fields (strings) or from a stay object with an array of child ages.
function stayFromQuery(query) {
  const ages = Array.isArray(query.childAges) ? query.childAges.join(',') : text(query.childAges);
  return {
    checkIn: text(query.checkIn),
    checkOut: text(query.checkOut),
    rooms: wholeNumber(query.rooms),
    adults: wholeNumber(query.adults),
    childAges: childAgesFromQuery(ages),
  };
}

// ---- Car rentals: branches, models, fleet, policies ----------------------------------------------------------------------

export const CAR_LOCATIONS = Object.freeze([
  { id: 'lagos_airport', providerId: PROVIDER_ID, code: 'LOS', name: 'Lagos Murtala Muhammed Airport', city: 'Lagos', countryCode: 'NG', currency: CURRENCY, timeZone: 'Africa/Lagos', oneWayFeeMinor: 5000000, fullCoverPerDayMinor: 1500000, youngDriverPerDayMinor: 1000000 },
  { id: 'lagos_island', providerId: PROVIDER_ID, code: null, name: 'Lagos Island City Branch', city: 'Lagos', countryCode: 'NG', currency: CURRENCY, timeZone: 'Africa/Lagos', oneWayFeeMinor: 3000000, fullCoverPerDayMinor: 1500000, youngDriverPerDayMinor: 1000000 },
  { id: 'london_heathrow', providerId: PROVIDER_ID, code: 'LHR', name: 'London Heathrow Airport', city: 'London', countryCode: 'GB', currency: CURRENCY, timeZone: 'Europe/London', oneWayFeeMinor: 6000000, fullCoverPerDayMinor: 2200000, youngDriverPerDayMinor: 1500000 },
  { id: 'london_euston', providerId: PROVIDER_ID, code: null, name: 'London Euston Branch', city: 'London', countryCode: 'GB', currency: CURRENCY, timeZone: 'Europe/London', oneWayFeeMinor: 4000000, fullCoverPerDayMinor: 2000000, youngDriverPerDayMinor: 1500000 },
  { id: 'dubai_airport', providerId: PROVIDER_ID, code: 'DXB', name: 'Dubai International Airport', city: 'Dubai', countryCode: 'AE', currency: CURRENCY, timeZone: 'Asia/Dubai', oneWayFeeMinor: 0, fullCoverPerDayMinor: 3000000, youngDriverPerDayMinor: 2000000 },
  { id: 'new_york_jfk', providerId: PROVIDER_ID, code: 'JFK', name: 'New York John F. Kennedy Airport', city: 'New York', countryCode: 'US', currency: CURRENCY, timeZone: 'America/New_York', oneWayFeeMinor: 0, fullCoverPerDayMinor: 3500000, youngDriverPerDayMinor: 2500000 },
]);

export const CAR_MODELS = Object.freeze([
  { id: 'economy_manual', name: 'Economy manual or similar', category: 'economy', transmission: 'manual', seats: 5, luggage: 2, doors: 4, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', prices: [{ currency: CURRENCY, dailyRateMinor: 4500000, depositMinor: 15000000, excessMinor: 50000000 }] },
  { id: 'compact_manual', name: 'Compact manual or similar', category: 'compact', transmission: 'manual', seats: 5, luggage: 2, doors: 4, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', prices: [{ currency: CURRENCY, dailyRateMinor: 6000000, depositMinor: 18000000, excessMinor: 55000000 }] },
  { id: 'compact_automatic', name: 'Compact automatic or similar', category: 'compact', transmission: 'automatic', seats: 5, luggage: 2, doors: 4, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', prices: [{ currency: CURRENCY, dailyRateMinor: 7500000, depositMinor: 20000000, excessMinor: 60000000 }] },
  { id: 'suv_automatic', name: 'SUV automatic or similar', category: 'suv', transmission: 'automatic', seats: 5, luggage: 3, doors: 5, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', prices: [{ currency: CURRENCY, dailyRateMinor: 12000000, depositMinor: 35000000, excessMinor: 90000000 }] },
  { id: 'people_carrier_automatic', name: 'People carrier automatic or similar', category: 'people_carrier', transmission: 'automatic', seats: 7, luggage: 4, doors: 5, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', prices: [{ currency: CURRENCY, dailyRateMinor: 18000000, depositMinor: 45000000, excessMinor: 100000000 }] },
]);

// Units of each model at each branch. A unit can be taken by another renter for some dates, so free can be zero.
export const CAR_FLEET = Object.freeze([
  { locationId: 'lagos_airport', modelId: 'economy_manual', units: 2 },
  { locationId: 'lagos_airport', modelId: 'compact_automatic', units: 2 },
  { locationId: 'lagos_airport', modelId: 'suv_automatic', units: 1 },
  { locationId: 'lagos_island', modelId: 'compact_manual', units: 1 },
  { locationId: 'lagos_island', modelId: 'people_carrier_automatic', units: 1 },
  { locationId: 'london_heathrow', modelId: 'economy_manual', units: 2 },
  { locationId: 'london_heathrow', modelId: 'compact_automatic', units: 2 },
  { locationId: 'london_heathrow', modelId: 'suv_automatic', units: 1 },
  { locationId: 'london_euston', modelId: 'compact_manual', units: 2 },
  { locationId: 'london_euston', modelId: 'people_carrier_automatic', units: 1 },
  { locationId: 'dubai_airport', modelId: 'suv_automatic', units: 2 },
  { locationId: 'dubai_airport', modelId: 'compact_automatic', units: 1 },
  { locationId: 'new_york_jfk', modelId: 'economy_manual', units: 1 },
  { locationId: 'new_york_jfk', modelId: 'compact_automatic', units: 2 },
]);

// One policy per vehicle class. Young drivers pay a daily fee where the class allows them.
export const CAR_POLICIES = Object.freeze([
  { providerId: PROVIDER_ID, vehicleClass: 'economy', minDriverAge: 21, youngDriverMaxAge: 24, minLicenceMonths: 12, licenceCountries: ['NG', 'GB', 'AE', 'US'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: PROVIDER_ID, vehicleClass: 'compact', minDriverAge: 21, youngDriverMaxAge: 24, minLicenceMonths: 12, licenceCountries: ['NG', 'GB', 'AE', 'US'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: PROVIDER_ID, vehicleClass: 'suv', minDriverAge: 25, youngDriverMaxAge: null, minLicenceMonths: 24, licenceCountries: ['NG', 'GB', 'AE', 'US'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: PROVIDER_ID, vehicleClass: 'people_carrier', minDriverAge: 25, youngDriverMaxAge: null, minLicenceMonths: 24, licenceCountries: ['NG', 'GB', 'AE', 'US'], maxAdditionalDrivers: 2, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
]);

const CATALOGUE = Object.freeze({
  providers: [{ id: PROVIDER_ID, name: 'Sample rental provider' }],
  locations: CAR_LOCATIONS,
  models: CAR_MODELS,
  fleet: CAR_FLEET,
  policies: CAR_POLICIES,
});

// The destination a search names, matched without regard to case: its id, its city or its label.
export function matchDestination(value) {
  const wanted = normalise(value);
  if (wanted === '') return null;
  return HOTEL_DESTINATIONS.find((item) => item.id === wanted
    || item.city.toLowerCase() === wanted
    || item.label.toLowerCase() === wanted) ?? null;
}

// The branch a search names, matched without regard to case: its id, its airport code or its name.
export function matchLocation(value) {
  const wanted = normalise(value);
  if (wanted === '') return null;
  return CAR_LOCATIONS.find((item) => item.id === wanted
    || item.name.toLowerCase() === wanted
    || (item.code !== null && item.code.toLowerCase() === wanted)) ?? null;
}

function locationById(id) {
  return CAR_LOCATIONS.find((item) => item.id === id) ?? null;
}

function policiesFor(providerId) {
  return CAR_POLICIES.filter((policy) => policy.providerId === providerId);
}

// The branch fields of a car search, with each branch resolved from the text the customer or the URL gave.
function carSearchFields(query) {
  const pickup = matchLocation(query.location);
  const dropOff = text(query.returnLocation) === '' ? '' : (matchLocation(query.returnLocation)?.id ?? text(query.returnLocation));
  return {
    location: pickup ? pickup.id : text(query.location),
    returnLocation: dropOff,
    pickupDate: text(query.pickupDate),
    pickupTime: text(query.pickupTime),
    returnDate: text(query.returnDate),
    returnTime: text(query.returnTime),
  };
}

function availabilityRows(input) {
  return CAR_FLEET
    .filter((unit) => unit.locationId === input.location)
    .map((unit) => {
      // Most date ranges keep at least one unit free. About one in nine is sold out, so that state still shows.
      const h = hash(`${unit.locationId}|${unit.modelId}|${input.pickupDate}|${input.returnDate}`);
      const occupied = h % 9 === 0 ? unit.units : h % Math.max(1, unit.units);
      return { modelId: unit.modelId, units: unit.units, free: unit.units - occupied };
    });
}

// Every model stocked at the pickup branch that the rules offer, and the ones with a free vehicle among them.
function offeredVehicles(input) {
  const pickup = locationById(input.location);
  const rows = availabilityRows(input);
  const all = buildCarResults(input, CATALOGUE, rows, policiesFor(pickup.providerId));
  const offered = all.filter((result) => result.free > 0);
  return { offered, notOffered: rows.length - offered.length };
}

function carFilters(query) {
  const errors = {};
  const filters = {};
  const category = text(query.category);
  if (category !== '') {
    if (VEHICLE_CLASSES.includes(category)) filters.category = category;
    else errors.category = 'Choose a vehicle category.';
  }
  const transmission = text(query.transmission) || 'any';
  if (!TRANSMISSIONS.includes(transmission)) errors.transmission = 'Choose a transmission.';
  else if (transmission !== 'any') filters.transmission = transmission;
  const seats = text(query.minSeats);
  if (seats !== '') {
    if (/^[1-9]$/.test(seats)) filters.minSeats = Number(seats);
    else errors.minSeats = 'Choose a number of seats from 1 to 9.';
  }
  const maxTotal = text(query.maxTotal);
  if (maxTotal !== '') {
    if (/^\d{1,9}$/.test(maxTotal)) filters.maxTotalMinor = Number(maxTotal) * minorPerMajor(CURRENCY);
    else errors.maxTotal = 'Enter a whole amount in the pickup currency.';
  }
  if (text(query.availableOnly) === '1') filters.availableOnly = true;
  const sort = text(query.sort) || 'price';
  if (!CAR_SORTS.includes(sort)) errors.sort = 'Choose a sort order.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, filters, sort };
}

function termsFor(pickup, vehicle, policy, result) {
  const days = result.basePrice.billableDays;
  const perDay = {
    fullCover: pickup.fullCoverPerDayMinor,
    youngDriver: pickup.youngDriverPerDayMinor,
  };
  return {
    mileagePolicy: vehicle.mileagePolicy,
    fuelPolicy: vehicle.fuelPolicy,
    deposit: { amountMinor: result.deposit.amountMinor, currency: CURRENCY, note: 'Held on the card at pickup. Not taken in this sample.' },
    excess: { amountMinor: result.excess.amountMinor, currency: CURRENCY, note: 'The most the renter pays for damage before full cover applies.' },
    insurance: {
      basic: 'Basic cover is included in the daily rate.',
      fullCover: { perDayMinor: perDay.fullCover, totalMinor: perDay.fullCover * days, currency: CURRENCY },
    },
    drivers: {
      minimumAge: policy.minDriverAge,
      youngDriver: policy.youngDriverMaxAge === null ? null : {
        fromAge: policy.minDriverAge,
        toAge: policy.youngDriverMaxAge,
        perDayMinor: perDay.youngDriver,
        currency: CURRENCY,
      },
      minimumLicenceMonths: policy.minLicenceMonths,
      licenceCountries: [...policy.licenceCountries],
      maxDrivers: 1 + policy.maxAdditionalDrivers,
    },
    rentalRules: {
      maxRentalDays: policy.maxRentalDays,
      branchHours: `${policy.branchOpen} to ${policy.branchClose}, half-hour times`,
      oneWayWithinCountryOnly: true,
    },
    cancellation: 'Free cancellation up to 24 hours before pickup. Nothing is paid in this sample.',
  };
}

function driverFromRequest(item) {
  const field = (key) => text(item?.[key]);
  return {
    role: item?.role === 'additional' ? 'additional' : 'lead',
    firstName: field('firstName'),
    lastName: field('lastName'),
    dateOfBirth: field('dateOfBirth'),
    licenceNumber: field('licenceNumber'),
    licenceCountry: field('licenceCountry'),
    licenceIssuedOn: field('licenceIssuedOn'),
    licenceExpiresOn: field('licenceExpiresOn'),
  };
}

// ---- The sample service ----------------------------------------------------------------------------------------------------

// The same method names and response shapes as api-client.js. The date is injectable for tests; the page uses the Lagos date.
export function createSampleInventory({ today: todayOf = () => todayInLagos() } = {}) {
  const today = () => todayOf();

  function hotelStayOrThrow(raw) {
    const parsed = parseStay(raw, today());
    if (!parsed.ok) throw invalid(parsed.errors);
    return parsed.stay;
  }

  function findRoom(propertyId, roomTypeId) {
    const property = HOTEL_PROPERTIES.find((item) => item.id === propertyId);
    const room = property?.rooms.find((item) => item.id === roomTypeId);
    return property && room ? { property, room } : null;
  }

  async function hotelDestinations() {
    return { status: 'ok', source: SOURCE, destinations: clone(HOTEL_DESTINATIONS) };
  }

  async function searchHotels(query = {}) {
    const destination = matchDestination(query.destinationId);
    const parsed = parseHotelSearch({
      destinationId: destination ? destination.id : text(query.destinationId),
      ...stayFromQuery(query),
    }, today());
    if (!parsed.ok) throw invalid(parsed.errors);
    const input = parsed.input;
    const sort = text(query.sort) || 'price';
    if (!HOTEL_SORTS.includes(sort)) throw invalid({ sort: 'Choose a sort order.' });
    const amenities = text(query.amenity).split(',').map((item) => item.trim()).filter(Boolean);
    const rawMax = text(query.maxTotal);
    if (rawMax !== '' && !/^\d{1,9}$/.test(rawMax)) throw invalid({ maxTotal: 'Enter a whole amount.' });
    const maxTotal = rawMax === '' ? undefined : Number(rawMax);
    const currency = text(query.currency);
    const scale = /^[A-Z]{3}$/.test(currency) ? minorPerMajor(currency) : null;
    if (maxTotal !== undefined && scale === null) throw invalid({ currency: 'Choose the currency the price limit is in.' });

    const properties = HOTEL_PROPERTIES.filter((item) => item.destinationId === input.destinationId);
    if (properties.length === 0) throw invalid({ destinationId: 'Choose a destination.' });
    const all = [];
    for (const property of properties) {
      const result = propertyResult(property, input);
      if (result !== null) all.push(result);
    }
    const results = sortHotelResults(filterHotelResults(all, {
      amenities,
      currency: maxTotal === undefined ? null : currency,
      maxTotalMinor: maxTotal === undefined || scale === null ? null : maxTotal * scale,
      availableOnly: text(query.availableOnly) === '1',
    }), sort);
    return {
      status: 'ok',
      source: SOURCE,
      search: input,
      results,
      notFitting: properties.length - all.length,
      amenities: amenitiesIn(all),
    };
  }

  async function getHotelProperty(query = {}) {
    const property = HOTEL_PROPERTIES.find((item) => item.id === text(query.id));
    if (!property) throw notFound();
    const stay = hotelStayOrThrow(stayFromQuery(query));
    const result = propertyResult(property, stay);
    if (result === null) throw invalid({ adults: 'No room at this property fits this group.' });
    return { status: 'ok', source: SOURCE, property: result, search: stay };
  }

  async function createHotelQuote({ stay } = {}) {
    const raw = stay ?? {};
    const found = findRoom(text(raw.propertyId), text(raw.roomTypeId));
    if (!found) throw invalid({ room: 'Choose a room to continue.' });
    const parsed = hotelStayOrThrow(raw);
    if (!isStayAllowed(found.room.occupancy, parsed.rooms, parsed.adults, parsed.childAges)) {
      throw invalid({ adults: 'This room does not fit this group.' });
    }
    if (remainingRooms(found.property, found.room, parsed.checkIn, parsed.checkOut) < parsed.rooms) {
      throw new ApiError(409, 'sold_out', 'This room is sold out for these dates. Search again for current rooms.');
    }
    const price = hotelRoomPrice(found.property, found.room, parsed);
    const key = `${found.property.id}|${found.room.id}|${parsed.checkIn}|${parsed.checkOut}|${parsed.rooms}|${parsed.adults}|${parsed.childAges.join(',')}`;
    return {
      quote: {
        id: `SAMPLE-HQ-${hash(key).toString(16).padStart(8, '0')}`,
        productType: 'hotel',
        status: 'sample',
        expiresAtUtc: null,
        currency: CURRENCY,
        amountMinor: price.totalMinor,
        breakdown: { lines: price.lines },
        stay: { ...parsed, nights: price.nights, roomTypeId: found.room.id },
        property: { id: found.property.id, name: found.property.name },
        room: { id: found.room.id, name: found.room.name },
        cancellation: found.property.cancellation,
        source: SOURCE,
        isSample: true,
      },
    };
  }

  async function createHotelBooking() {
    throw bookingUnavailable();
  }

  async function cancelHotelBooking() {
    throw bookingUnavailable();
  }

  async function carRentalLocations() {
    return {
      status: 'ok',
      source: SOURCE,
      providers: clone(CATALOGUE.providers),
      locations: clone(CAR_LOCATIONS),
      models: clone(CAR_MODELS.map((model) => ({ ...model, prices: undefined }))),
      policies: clone(CAR_POLICIES),
    };
  }

  function carSearchInput(query) {
    const raw = carSearchFields(query ?? {});
    if (!locationById(raw.location)) throw invalid({ location: 'Choose a pickup location.' });
    const parsed = parseCarSearch(raw, today(), policiesFor(locationById(raw.location).providerId));
    if (!parsed.ok) throw invalid(parsed.errors);
    return parsed.input;
  }

  async function searchCarRentals(query = {}) {
    const input = carSearchInput(query);
    const options = carFilters(query);
    if (!options.ok) throw invalid(options.errors);
    const { offered, notOffered } = offeredVehicles(input);
    return {
      status: 'ok',
      source: SOURCE,
      search: input,
      results: sortCarResults(filterCarResults(offered, options.filters), options.sort),
      notOffered,
    };
  }

  async function getCarVehicle(query = {}) {
    const input = carSearchInput(query);
    const vehicle = CAR_MODELS.find((item) => item.id === text(query.model));
    const found = vehicle ? offeredVehicles(input).offered.find((result) => result.modelId === vehicle.id) : undefined;
    if (!found) throw notFound('We could not find that. This vehicle is not offered for these dates.');
    const pickup = locationById(input.location);
    const policy = policiesFor(pickup.providerId).find((item) => item.vehicleClass === vehicle.category);
    return {
      status: 'ok',
      source: SOURCE,
      search: input,
      vehicle: found,
      terms: termsFor(pickup, vehicle, policy, found),
    };
  }

  async function createCarQuote({ search, model, fullCover, drivers } = {}) {
    const input = carSearchInput(search ?? {});
    const pickup = locationById(input.location);
    const policies = policiesFor(pickup.providerId);
    const vehicle = CAR_MODELS.find((item) => item.id === model);
    if (!vehicle) throw invalid({ model: 'Choose a vehicle.' });
    const policy = policies.find((item) => item.vehicleClass === vehicle.category);
    if (!policy || !CAR_FLEET.some((unit) => unit.locationId === pickup.id && unit.modelId === vehicle.id)) {
      throw invalid({ model: 'This vehicle is not offered at this branch.' });
    }
    const found = offeredVehicles(input).offered.find((result) => result.modelId === vehicle.id);
    if (!found) throw new ApiError(409, 'sold_out', 'This vehicle is sold out for these dates. Search again for current vehicles.');

    const list = Array.isArray(drivers) ? drivers.map(driverFromRequest) : [];
    if (list.length < 1 || list.length > 4 || list[0].role !== 'lead') {
      throw invalid({ drivers: 'Add the lead renter and up to three additional drivers.' });
    }
    const dates = { pickupDate: input.pickupDate, returnDate: input.returnDate, today: today() };
    const errors = driversErrors(list, dates, policy);
    if (Object.keys(errors).length > 0) throw invalid(errors);
    const facts = list.map((driver) => driverFacts(driver, dates, policy));
    if (facts.some((fact) => fact === null)) throw invalid({ drivers: 'Check the driver dates.' });
    const hours = rentalHours(input.pickupDate, input.pickupTime, input.returnDate, input.returnTime, policy);
    if (hours === null) throw invalid({ pickupTime: 'Check the rental times.' });

    const oneWay = input.location !== input.returnLocation;
    const dropOff = locationById(input.returnLocation);
    const price = priceRental({
      currency: CURRENCY,
      dailyRateMinor: vehicle.prices[0].dailyRateMinor,
      fullCoverPerDayMinor: pickup.fullCoverPerDayMinor,
      youngDriverPerDayMinor: pickup.youngDriverPerDayMinor,
      oneWayFeeMinor: pickup.oneWayFeeMinor,
      hours,
      includeFullCover: fullCover === true,
      youngDriverCount: facts.filter((fact) => fact.youngDriver).length,
      oneWay,
    });
    const key = `${vehicle.id}|${pickup.id}|${dropOff.id}|${input.pickupDate}|${input.pickupTime}|${input.returnDate}|${input.returnTime}|${fullCover === true}|${list.length}`;
    return {
      quote: {
        id: `SAMPLE-CQ-${hash(key).toString(16).padStart(8, '0')}`,
        productType: 'car_rental',
        status: 'sample',
        expiresAtUtc: null,
        holdEndsLocal: null,
        currency: CURRENCY,
        amountMinor: price.totalMinor,
        breakdown: price.lines,
        rental: {
          modelId: vehicle.id,
          modelName: vehicle.name,
          locationId: pickup.id,
          returnLocationId: dropOff.id,
          pickupLocation: pickup.name,
          returnLocation: dropOff.name,
          pickupLocal: { date: input.pickupDate, time: input.pickupTime, timeZone: pickup.timeZone },
          returnLocal: { date: input.returnDate, time: input.returnTime, timeZone: dropOff.timeZone },
          billableDays: price.billableDays,
          oneWay,
          fullCover: fullCover === true,
          driverCount: list.length,
        },
        source: SOURCE,
        isSample: true,
      },
    };
  }

  async function getCarQuote() {
    throw notFound('We could not find that. Sample quotes are not stored.');
  }

  async function createCarBooking() {
    throw bookingUnavailable();
  }

  async function cancelCarBooking() {
    throw bookingUnavailable();
  }

  return Object.freeze({
    hotelDestinations,
    searchHotels,
    getHotelProperty,
    createHotelQuote,
    createHotelBooking,
    cancelHotelBooking,
    carRentalLocations,
    searchCarRentals,
    getCarVehicle,
    createCarQuote,
    getCarQuote,
    createCarBooking,
    cancelCarBooking,
  });
}

// The sample service the views use when no API is configured.
export const sampleInventory = createSampleInventory();
