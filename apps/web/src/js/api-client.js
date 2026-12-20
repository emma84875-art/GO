// Browser client for the GO API. Every request goes to the configured API origin with a bearer token from the
// signed-in session. Responses are read as data. Error copy comes from fixed text here, and the server's short
// customer message is shown only for the statuses it is written for.

export class ApiError extends Error {
  constructor(status, code, message, errors = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

const GENERIC = {
  401: 'Your sign-in has ended. Sign in again to continue.',
  403: 'This account cannot use booking.',
  404: 'We could not find that. Check the link and try again.',
  422: 'Please check the details you entered.',
  500: 'Something went wrong on our side. Please try again.',
  503: 'Booking is not available right now. Please try again later.',
};

function messageFor(status, data) {
  if (data && typeof data.message === 'string' && data.message.length > 0 && data.message.length <= 300 && status !== 500) {
    return data.message;
  }
  return GENERIC[status] ?? 'Something went wrong. Please try again.';
}

export function createApiClient({ baseUrl, getToken, fetchImpl = globalThis.fetch, timeoutMs = 20000 }) {
  async function call(method, path, { body, idempotencyKey, query, auth = true } = {}) {
    if (!baseUrl) throw new ApiError(0, 'not_connected', 'Booking is not connected in this build. GO does not show prices it cannot book.');
    const token = auth ? getToken() : null;
    if (auth && !token) throw new ApiError(401, 'sign_in_required', 'Sign in to continue.');

    const url = new URL(path, baseUrl);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url.href, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw new ApiError(0, 'timeout', 'GO did not answer in time. Check your connection and try again.');
      throw new ApiError(0, 'network', 'We could not reach GO. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const code = typeof data?.status === 'string' ? data.status : `http_${response.status}`;
      const errors = data?.errors && typeof data.errors === 'object' ? data.errors : null;
      throw new ApiError(response.status, code, messageFor(response.status, data), errors);
    }
    return data;
  }

  return {
    devSession: () => call('POST', '/api/dev/session', { auth: false }),
    createQuote: ({ search, offerId, idempotencyKey }) => call('POST', '/api/flights/quotes', {
      body: { search, offerId },
      idempotencyKey,
    }),
    createBooking: ({ quoteId, passengers, idempotencyKey }) => call('POST', '/api/flights/bookings', {
      body: { quoteId, passengers },
      idempotencyKey,
    }),
    listTrips: () => call('GET', '/api/trips'),
    getTrip: (id) => call('GET', '/api/trip', { query: { id } }),
    cancelBooking: ({ bookingId }) => call('POST', '/api/flights/bookings/cancel', { body: { bookingId } }),
    hotelDestinations: () => call('GET', '/api/hotels/destinations', { auth: false }),
    searchAirports: (text) => call('GET', '/api/airports/search', { query: { q: text }, auth: false }),
    lookupAirports: (codes) => call('GET', '/api/airports/lookup', { query: { codes: codes.join(',') }, auth: false }),
    searchHotels: (query) => call('GET', '/api/hotels/search', { query, auth: false }),
    getHotelProperty: (query) => call('GET', '/api/hotels/property', { query, auth: false }),
    createHotelQuote: ({ stay, idempotencyKey }) => call('POST', '/api/hotels/quotes', { body: stay, idempotencyKey }),
    createHotelBooking: ({ quoteId, guest, idempotencyKey }) => call('POST', '/api/hotels/bookings', {
      body: { quoteId, guest },
      idempotencyKey,
    }),
    cancelHotelBooking: ({ bookingId }) => call('POST', '/api/hotels/bookings/cancel', { body: { bookingId } }),
    carRentalLocations: () => call('GET', '/api/car-rentals/locations', { auth: false }),
    searchCarRentals: (query) => call('GET', '/api/car-rentals/search', { query, auth: false }),
    getCarVehicle: (query) => call('GET', '/api/car-rentals/vehicle', { query, auth: false }),
    createCarQuote: ({ search, model, fullCover, drivers, idempotencyKey }) => call('POST', '/api/car-rentals/quotes', {
      body: { ...search, model, fullCover, drivers },
      idempotencyKey,
    }),
    getCarQuote: (id) => call('GET', '/api/car-rentals/quote', { query: { id }, auth: true }),
    createCarBooking: ({ quoteId, drivers, idempotencyKey }) => call('POST', '/api/car-rentals/bookings', {
      body: { quoteId, drivers },
      idempotencyKey,
    }),
    cancelCarBooking: ({ bookingId }) => call('POST', '/api/car-rentals/bookings/cancel', { body: { bookingId } }),
  };
}
