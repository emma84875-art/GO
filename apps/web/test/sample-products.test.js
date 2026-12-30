// Sample inventory for flights, hotels, car rentals and airports. These tests check three things: the sample offers pass
// the same validator the live results pass, representative airports from each region are found, and no sample path can
// create a booking or a reference number.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { sampleOffersFor, sampleQuoteFor, searchSampleAirports, lookupSampleAirports, requestFromInput, localToUtc } from '../src/js/sample-flights.js';
import { isOfferShape } from '../src/js/flight-client.js';
import { api } from '../src/js/api.js';
import { ApiError } from '../src/js/api-client.js';
import { sampleInventory, BOOKING_UNAVAILABLE } from '../src/js/sample-hotels-cars.js';

const NOW = new Date('2026-12-20T09:00:00Z');
const oneWay = (origin, destination, departureDate = '2027-02-01') => ({
  origin, destination, departureDate, passengers: 1, adults: 1, children: 0, infants: 0, cabin: 'economy', displayCurrency: 'NGN',
});

describe('sample flight offers', () => {
  test('every sample offer passes the same validator the live results pass', () => {
    for (const [origin, destination] of [['LOS', 'LHR'], ['LOS', 'JFK'], ['LOS', 'DXB'], ['LHR', 'CDG'], ['IST', 'DXB']]) {
      const offers = sampleOffersFor(oneWay(origin, destination), NOW);
      assert.ok(offers.length > 0, `${origin}-${destination} has offers`);
      for (const offer of offers) assert.equal(isOfferShape(offer), true, offer.id);
    }
  });

  test('a round trip carries the return journey and both directions in the price', () => {
    const offers = sampleOffersFor({ ...oneWay('LOS', 'JFK'), returnDate: '2027-02-10' }, NOW);
    assert.ok(offers.every((offer) => Array.isArray(offer.returnSegments) && offer.returnSegments[0].origin === 'JFK'));
    const single = sampleOffersFor(oneWay('LOS', 'JFK'), NOW);
    assert.equal(offers[0].displayPrice.amountMinor, single[0].displayPrice.amountMinor * 2);
  });

  test('a route outside the sample table returns no offers rather than an invented flight', () => {
    assert.equal(sampleOffersFor(oneWay('LOS', 'SYD'), NOW).length, 0);
    assert.equal(sampleOffersFor(oneWay('LOS', 'LOS'), NOW).length, 0);
  });

  test('a non-naira display currency returns no sample offers', () => {
    assert.equal(sampleOffersFor({ ...oneWay('LOS', 'LHR'), displayCurrency: 'USD' }, NOW).length, 0);
  });

  test('local times convert to UTC with the zone rules, including daylight saving', () => {
    assert.equal(localToUtc('2027-02-01', '08:30', 'Africa/Lagos'), '2027-02-01T07:30:00Z');
    assert.equal(localToUtc('2027-07-01', '08:30', 'Europe/London'), '2027-07-01T07:30:00Z');
    assert.equal(localToUtc('2027-02-01', '08:30', 'Europe/London'), '2027-02-01T08:30:00Z');
  });

  test('the sample quote is a price only and carries no hold', () => {
    const input = { tripType: 'one_way', origin: 'LOS', destination: 'LHR', departureDate: '2027-02-01', passengers: { adults: 1, children: 0, infants: 0 }, cabin: 'economy', displayCurrency: 'NGN' };
    const [offer] = sampleOffersFor(requestFromInput(input), NOW);
    const quote = sampleQuoteFor(input, offer.id);
    assert.equal(quote.isSample, true);
    assert.equal(quote.status, 'sample');
    assert.notEqual(quote.status, 'held');
    assert.equal(quote.amountMinor, offer.displayPrice.amountMinor);
  });
});

describe('sample airports', () => {
  test('representative African, Asian, European and American airports are found by code, city and name', () => {
    const cases = [
      ['LOS', 'LOS'], ['Lagos', 'LOS'], ['Accra', 'ACC'],
      ['DXB', 'DXB'], ['Dubai', 'DXB'],
      ['LHR', 'LHR'], ['London', 'LHR'], ['Charles de Gaulle', 'CDG'], ['Istanbul', 'IST'],
      ['JFK', 'JFK'], ['New York', 'JFK'],
    ];
    for (const [query, iata] of cases) {
      const answer = searchSampleAirports(query);
      assert.ok(answer.results.some((airport) => airport.iata === iata), `${query} finds ${iata}`);
    }
  });

  test('a country name finds the airports in that country', () => {
    assert.ok(searchSampleAirports('United Kingdom').results.some((airport) => airport.iata === 'LHR'));
  });

  test('an empty query gives no results, and an unknown place gives none', () => {
    assert.equal(searchSampleAirports('').total, 0);
    assert.equal(searchSampleAirports('Atlantis').total, 0);
  });

  test('lookup returns only the requested sample airports', () => {
    const answer = lookupSampleAirports(['los', 'JFK', 'SYD']);
    assert.deepEqual(answer.airports.map((airport) => airport.iata).sort(), ['JFK', 'LOS']);
  });
});

const NOT_CONNECTED_MESSAGE = 'Booking is not connected in this build. GO does not show prices it cannot book.';

describe('no sample path creates a booking', () => {
  test('flight, hotel and car booking calls refuse in sample mode', async () => {
    const calls = [
      () => api.createBooking({ quoteId: 'x', passengers: [] }),
      () => api.createHotelBooking({ quoteId: 'x', guest: {} }),
      () => api.createCarBooking({ quoteId: 'x', drivers: [] }),
      () => api.cancelHotelBooking({ bookingId: 'x' }),
      () => api.cancelCarBooking({ bookingId: 'x' }),
    ];
    for (const call of calls) {
      await assert.rejects(call, (error) => {
        assert.ok(error instanceof ApiError);
        // Either refusal is correct: sample mode says BOOKING_UNAVAILABLE; with sample inventory off the API is not connected.
        assert.ok([BOOKING_UNAVAILABLE, NOT_CONNECTED_MESSAGE].includes(error.message), error.message);
        return true;
      });
    }
  });

  test('sample hotel and car data carries no booking, confirmation or ticket wording', async () => {
    const hotels = await sampleInventory.searchHotels({ destinationId: 'lagos', checkIn: '2027-02-01', checkOut: '2027-02-04', rooms: '1', adults: '2' });
    const cars = await sampleInventory.searchCarRentals({ location: 'lagos_airport', returnLocation: 'lagos_airport', pickupDate: '2027-02-01', pickupTime: '10:00', returnDate: '2027-02-04', returnTime: '10:00' });
    const sampleFlights = sampleOffersFor(oneWay('LOS', 'LHR'), NOW);
    const text = JSON.stringify([hotels, cars, sampleFlights]);
    assert.doesNotMatch(text, /confirmation number|booking reference|PNR|ticket number|e-ticket/i);
  });
});
