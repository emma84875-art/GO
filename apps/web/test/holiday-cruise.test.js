// Holiday package and cruise sailing logic, and the simulated catalogue they search. These tests cover search matching,
// validation, sorting, price calculation in kobo, and the rule that no record presents itself as a live booking.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  validateHolidaySearch,
  validateCruiseSearch,
  searchHolidays,
  searchCruises,
  holidayPriceBreakdown,
  cruisePriceBreakdown,
  lowestCabinNaira,
  parseTravellers,
  isIsoDate,
  findCabin,
  MAX_TRAVELLERS,
} from '../src/js/holiday-cruise-logic.js';
import { HOLIDAY_PACKAGES, CRUISE_SAILINGS, SIMULATED_NOTICE } from '../src/js/simulated-catalogue.js';

const TODAY = '2027-01-01';

describe('holiday search validation', () => {
  test('a complete search has no errors', () => {
    assert.deepEqual(validateHolidaySearch({ destination: 'Bali', start: '2027-02-01', travellers: '2' }, TODAY), {});
  });

  test('destination, date and traveller problems are each reported', () => {
    const errors = validateHolidaySearch({ destination: '  ', start: '', travellers: '0' }, TODAY);
    assert.ok(errors.destination);
    assert.ok(errors.start);
    assert.ok(errors.travellers);
  });

  test('a start date before today is refused', () => {
    assert.ok(validateHolidaySearch({ destination: 'Bali', start: '2026-12-31', travellers: '1' }, TODAY).start);
  });

  test('traveller counts must be whole numbers from 1 to the maximum', () => {
    assert.equal(parseTravellers('1'), 1);
    assert.equal(parseTravellers(String(MAX_TRAVELLERS)), MAX_TRAVELLERS);
    assert.equal(parseTravellers('10'), null);
    assert.equal(parseTravellers('2.5'), null);
    assert.equal(parseTravellers('-1'), null);
    assert.equal(parseTravellers(''), null);
  });

  test('impossible calendar dates are not valid ISO dates', () => {
    assert.equal(isIsoDate('2027-02-30'), false);
    assert.equal(isIsoDate('2027-2-1'), false);
    assert.equal(isIsoDate('2027-02-01'), true);
  });
});

describe('holiday search results', () => {
  test('Africa, Asia, Europe and Americas destinations are all searchable', () => {
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Zanzibar' }).length === 1);
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Bali' }).length === 1);
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Amalfi' }).length === 1);
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Cartagena' }).length === 1);
  });

  test('region and country names match case-insensitively', () => {
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'africa' }).length >= 2);
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'JAPAN' }).some((pkg) => pkg.id === 'SIM-HOL-004'));
    assert.ok(searchHolidays(HOLIDAY_PACKAGES, { destination: 'italy' }).some((pkg) => pkg.id === 'SIM-HOL-005'));
  });

  test('every typed word must match, so unrelated words return nothing', () => {
    assert.equal(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Bali Zanzibar' }).length, 0);
  });

  test('an unknown destination returns no packages', () => {
    assert.equal(searchHolidays(HOLIDAY_PACKAGES, { destination: 'Atlantis' }).length, 0);
  });

  test('price sort uses the total for the number of travellers', () => {
    const sorted = searchHolidays(HOLIDAY_PACKAGES, { destination: '', travellers: 3, sort: 'price_asc' });
    for (let index = 1; index < sorted.length; index += 1) {
      assert.ok(sorted[index - 1].perPersonNaira <= sorted[index].perPersonNaira);
    }
  });

  test('duration sort puts the shortest package first', () => {
    const sorted = searchHolidays(HOLIDAY_PACKAGES, { sort: 'duration_asc' });
    assert.equal(sorted[0].nights, Math.min(...HOLIDAY_PACKAGES.map((pkg) => pkg.nights)));
  });
});

describe('holiday pricing', () => {
  test('the breakdown is per person times travellers, in kobo', () => {
    const pkg = HOLIDAY_PACKAGES.find((item) => item.id === 'SIM-HOL-003');
    const breakdown = holidayPriceBreakdown(pkg, 3);
    assert.equal(breakdown.perPerson, 1280000 * 100);
    assert.equal(breakdown.total, 1280000 * 100 * 3);
    assert.equal(breakdown.currency, 'NGN');
    assert.equal(Number.isInteger(breakdown.total), true);
  });
});

describe('cruise search validation', () => {
  test('port, date and trip length are required', () => {
    const errors = validateCruiseSearch({ port: '', start: '', nights: 'forever' }, TODAY);
    assert.ok(errors.port);
    assert.ok(errors.start);
    assert.ok(errors.nights);
  });

  test('a valid cruise search has no errors', () => {
    assert.deepEqual(validateCruiseSearch({ port: 'Miami', start: '2027-02-05', nights: 'short' }, TODAY), {});
  });
});

describe('cruise search results', () => {
  test('departure ports from Africa-adjacent Europe, Asia and the Americas are searchable', () => {
    assert.ok(searchCruises(CRUISE_SAILINGS, { port: 'Lisbon' }).length >= 1);
    assert.ok(searchCruises(CRUISE_SAILINGS, { port: 'Singapore' }).length === 1);
    assert.ok(searchCruises(CRUISE_SAILINGS, { port: 'Miami' }).length === 1);
  });

  test('a port that is only a call on the route still matches', () => {
    assert.ok(searchCruises(CRUISE_SAILINGS, { port: 'Nassau' }).some((sailing) => sailing.id === 'SIM-CRU-003'));
  });

  test('trip length bands filter sailings', () => {
    const long = searchCruises(CRUISE_SAILINGS, { nights: 'long' });
    assert.ok(long.every((sailing) => sailing.nights >= 9));
    assert.ok(long.length >= 1);
    const medium = searchCruises(CRUISE_SAILINGS, { nights: 'medium' });
    assert.ok(medium.every((sailing) => sailing.nights >= 6 && sailing.nights <= 8));
  });

  test('the lowest fare ignores sold-out cabins', () => {
    const sailing = {
      cabins: [
        { category: 'Inside', perPersonNaira: 100, availability: 'Sold out' },
        { category: 'Balcony', perPersonNaira: 500, availability: 'Available' },
      ],
    };
    assert.equal(lowestCabinNaira(sailing), 500);
  });
});

describe('cruise pricing and cabins', () => {
  test('a cabin breakdown is per person times travellers, in kobo', () => {
    const sailing = CRUISE_SAILINGS.find((item) => item.id === 'SIM-CRU-001');
    const cabin = findCabin(sailing, 'Balcony');
    const breakdown = cruisePriceBreakdown(cabin, 2);
    assert.equal(breakdown.total, 1890000 * 100 * 2);
  });

  test('an unknown cabin category is not found', () => {
    const sailing = CRUISE_SAILINGS[0];
    assert.equal(findCabin(sailing, 'Penthouse'), null);
  });
});

describe('simulated catalogue', () => {
  test('ids are unique across holidays and cruises', () => {
    const ids = [...HOLIDAY_PACKAGES, ...CRUISE_SAILINGS].map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('every package has an itinerary, inclusions, departures and a positive price', () => {
    for (const pkg of HOLIDAY_PACKAGES) {
      assert.ok(pkg.itinerary.length >= 2, pkg.id);
      assert.ok(pkg.inclusions.length >= 1, pkg.id);
      assert.ok(pkg.departures.length >= 1, pkg.id);
      assert.ok(pkg.perPersonNaira > 0, pkg.id);
      assert.ok(pkg.departures.every(isIsoDate), pkg.id);
    }
  });

  test('every sailing has ports, cabins and a positive fare', () => {
    for (const sailing of CRUISE_SAILINGS) {
      assert.ok(sailing.ports.length >= 2, sailing.id);
      assert.ok(sailing.cabins.length >= 1, sailing.id);
      assert.ok(sailing.cabins.every((cabin) => cabin.perPersonNaira > 0), sailing.id);
      assert.ok(sailing.departures.every(isIsoDate), sailing.id);
    }
  });

  test('the sample notice says the data is simulated', () => {
    assert.match(SIMULATED_NOTICE, /simulated/i);
    assert.match(SIMULATED_NOTICE, /not live/i);
  });

  test('no record carries a booking, confirmation or ticket reference', () => {
    const text = JSON.stringify([HOLIDAY_PACKAGES, CRUISE_SAILINGS]);
    assert.doesNotMatch(text, /confirmation|booking ref|PNR|ticket number/i);
  });
});

// The sample catalogue has one sailing per port, so the sort orders are checked here on a set of test sailings.
describe('cruise sort orders', () => {
  const sailing = (id, nights, perPersonNaira) => ({
    id, name: id, line: 'Test line', departurePort: 'Testport', departureCountry: 'Testland', ports: ['Testport'], nights, cabins: [{ category: 'Inside', perPersonNaira, availability: 'Available' }],
  });
  const sailings = [sailing('C', 10, 2000000), sailing('A', 4, 1000000), sailing('B', 7, 1500000)];

  test('lowest price orders by the cheapest cabin, ascending', () => {
    const ids = searchCruises(sailings, { port: 'Testport', sort: 'price_asc' }).map((s) => s.id);
    assert.deepEqual(ids, ['A', 'B', 'C']);
  });

  test('highest price orders by the cheapest cabin, descending', () => {
    const ids = searchCruises(sailings, { port: 'Testport', sort: 'price_desc' }).map((s) => s.id);
    assert.deepEqual(ids, ['C', 'B', 'A']);
  });

  test('shortest first orders by nights, then price', () => {
    const ids = searchCruises(sailings, { port: 'Testport', sort: 'duration_asc' }).map((s) => s.id);
    assert.deepEqual(ids, ['A', 'B', 'C']);
  });
});
