// The one GO API client for the browser. Every request goes to the configured API origin. Customer data is never stored.
import config from '../config.js';
import { ApiError, createApiClient } from './api-client.js';
import { accessToken } from './journey-state.js';
import { sampleInventory, BOOKING_UNAVAILABLE } from './sample-hotels-cars.js';
import { sampleQuoteFor, searchSampleAirports, lookupSampleAirports } from './sample-flights.js';

const client = createApiClient({ baseUrl: config.API_BASE_URL, getToken: accessToken });

// Hotel and car methods use labelled sample inventory when no API is configured and sample inventory is on. The
// booking and cancel methods are in the list too, so in sample mode they refuse and never create a booking. Flight
// methods always go through the real client, which refuses while no API is configured.
const SAMPLE_METHODS = [
  'hotelDestinations', 'searchHotels', 'getHotelProperty', 'createHotelQuote', 'createHotelBooking', 'cancelHotelBooking',
  'carRentalLocations', 'searchCarRentals', 'getCarVehicle', 'createCarQuote', 'getCarQuote', 'createCarBooking', 'cancelCarBooking',
];

const useSample = !config.API_BASE_URL && config.SAMPLE_INVENTORY === true;

// Flight quotes are sample prices. A flight booking is refused in sample mode, so no booking can be created.
const sampleFlights = {
  async createQuote({ search, offerId } = {}) {
    const quote = sampleQuoteFor(search ?? {}, offerId);
    if (!quote) throw new ApiError(409, 'offer_unavailable', 'That sample fare is no longer available. Search again.');
    return { quote };
  },
  async createBooking() {
    throw new ApiError(501, 'booking_unavailable', BOOKING_UNAVAILABLE);
  },
};

// Airport search and lookup use the sample airports when no airport service is connected. Real service answers win.
const sampleAirports = {
  async searchAirports(text) {
    return searchSampleAirports(text);
  },
  async lookupAirports(codes) {
    return lookupSampleAirports(codes);
  },
};

export const api = useSample
  ? { ...client, ...Object.fromEntries(SAMPLE_METHODS.map((name) => [name, sampleInventory[name]])), ...sampleFlights, ...sampleAirports }
  : client;
