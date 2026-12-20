import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MAX_ROOMS,
  buildPropertyResult,
  buildSearchResults,
  childAgesFromQuery,
  filterHotelResults,
  findRoom,
  fixtureOffer,
  isStayAllowed,
  parseHotelSearch,
  priceStay,
  propertiesIn,
  sortHotelResults,
  amenitiesIn,
  FIXTURE_PROPERTIES,
  type HotelSearchInput,
} from '../src/index.ts';

const TODAY = '2027-02-01';
const DOUBLE = { minAdults: 1, maxAdults: 2, maxChildren: 1, maxOccupancy: 3, childMaxAge: 11 };
const FAMILY = { minAdults: 2, maxAdults: 2, maxChildren: 2, maxOccupancy: 4, childMaxAge: 11 };

function stayInput(overrides: Partial<HotelSearchInput> = {}): HotelSearchInput {
  return { destinationId: 'lagos', checkIn: '2027-03-01', checkOut: '2027-03-04', rooms: 1, adults: 2, childAges: [], ...overrides };
}

// Every room of every property, with plenty of rooms free unless a test overrides it.
function fullAvailability(value = 10): Map<string, number> {
  const map = new Map<string, number>();
  for (const property of FIXTURE_PROPERTIES) for (const room of property.rooms) map.set(`${property.id}|${room.id}`, value);
  return map;
}

describe('stay rules across rooms', () => {
  test('one room follows the single-room occupancy rule', () => {
    assert.equal(isStayAllowed(DOUBLE, 1, 2, [8]), true);
    assert.equal(isStayAllowed(DOUBLE, 1, 3, []), false);
    assert.equal(isStayAllowed(DOUBLE, 1, 2, [12]), false);
  });

  test('two rooms accept guests split between them, and refuse totals no split can satisfy', () => {
    assert.equal(isStayAllowed(DOUBLE, 2, 4, []), true, 'two doubles for four adults');
    assert.equal(isStayAllowed(DOUBLE, 2, 5, []), false, 'five adults need more than two doubles');
    assert.equal(isStayAllowed(DOUBLE, 2, 2, [8, 9]), true, 'one child in each room');
    assert.equal(isStayAllowed(DOUBLE, 2, 2, [8, 9, 10]), false, 'three children exceed two rooms of one child each');
    assert.equal(isStayAllowed(FAMILY, 2, 4, [1, 2, 3, 4]), true, 'two family rooms, two adults and two children each');
    assert.equal(isStayAllowed(FAMILY, 2, 3, []), false, 'family rooms need two adults each');
  });

  test('rooms are limited to the maximum and must be whole numbers', () => {
    assert.equal(isStayAllowed(DOUBLE, MAX_ROOMS + 1, 2, []), false);
    assert.equal(isStayAllowed(DOUBLE, 0, 2, []), false);
    assert.equal(isStayAllowed(DOUBLE, 1.5, 2, []), false);
  });

  test('a rule that is not valid allows nothing', () => {
    assert.equal(isStayAllowed({ ...DOUBLE, childMaxAge: undefined }, 1, 1, [3]), false);
  });
});

describe('pricing with several rooms', () => {
  test('the room rate is charged for every room and every night', () => {
    const room = findRoom('fixture_lagos_marina', 'standard_double')!;
    const priced = priceStay({ room, currency: 'NGN', checkIn: '2027-03-01', checkOut: '2027-03-03', rooms: 2, adults: 4, childAges: [] });
    assert.equal(priced.ok, true);
    if (!priced.ok) return;
    assert.equal(priced.rooms, 2);
    assert.equal(priced.totalMinor, 8_500_000 * 2 * 2);
    assert.match(priced.lines[0].label, /2 rooms, 2 nights/);
  });

  test('children are charged per child per night on top of the rooms', () => {
    const room = findRoom('fixture_lagos_marina', 'standard_double')!;
    const priced = priceStay({ room, currency: 'NGN', checkIn: '2027-03-01', checkOut: '2027-03-02', rooms: 2, adults: 2, childAges: [5] });
    assert.equal(priced.ok && priced.totalMinor, 8_500_000 * 2 + 1_500_000);
  });

  test('a group that no split of rooms allows is not priced', () => {
    const room = findRoom('fixture_lagos_marina', 'family_room')!;
    assert.deepEqual(priceStay({ room, currency: 'NGN', checkIn: '2027-03-01', checkOut: '2027-03-02', rooms: 1, adults: 3, childAges: [] }), { ok: false, reason: 'occupancy' });
  });

  test('a fixture offer carries its room count, and an unknown room has no offer', () => {
    const offer = fixtureOffer('fixture_lagos_marina', 'standard_double', { checkIn: '2027-03-01', checkOut: '2027-03-02', rooms: 2, adults: 2, childAges: [] });
    assert.equal(offer?.rooms, 2);
    assert.equal(offer?.totalMinor, 17_000_000);
    assert.equal(offer?.isFixture, true);
    assert.equal(fixtureOffer('fixture_lagos_marina', 'missing_room', { checkIn: '2027-03-01', checkOut: '2027-03-02', adults: 1, childAges: [] }), null);
  });
});

describe('search input', () => {
  test('a valid search is accepted with its values', () => {
    const parsed = parseHotelSearch({ destinationId: 'lagos', checkIn: '2027-03-01', checkOut: '2027-03-04', rooms: 1, adults: 2, childAges: [7] }, TODAY);
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.deepEqual(parsed.input.childAges, [7]);
  });

  test('unknown destinations, past dates, bad stays and bad guests are each reported by field', () => {
    const parsed = parseHotelSearch({ destinationId: 'Atlantis Bay', checkIn: '2027-01-01', checkOut: '2027-01-01', rooms: 9, adults: 0, childAges: [18] }, TODAY);
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.deepEqual(Object.keys(parsed.errors).sort(), ['adults', 'checkIn', 'checkOut', 'childAges', 'destinationId', 'rooms']);
  });

  test('check-in must be within a year, and the stay may not exceed 28 nights', () => {
    assert.equal(parseHotelSearch({ destinationId: 'lagos', checkIn: '2029-01-01', checkOut: '2029-01-02', rooms: 1, adults: 1 }, TODAY).ok, false);
    const long = parseHotelSearch({ destinationId: 'lagos', checkIn: '2027-03-01', checkOut: '2027-04-15', rooms: 1, adults: 1 }, TODAY);
    assert.equal(long.ok, false);
  });

  test('query text for child ages is read strictly', () => {
    assert.deepEqual(childAgesFromQuery('5,11'), [5, 11]);
    assert.deepEqual(childAgesFromQuery(''), []);
    assert.ok(Number.isNaN(childAgesFromQuery('5,x')[1]), 'a non-number is kept so validation refuses it');
  });
});

describe('results', () => {
  test('a Lagos search lists only Lagos properties, each with the rooms that fit the group', () => {
    const results = buildSearchResults(stayInput(), fullAvailability());
    assert.deepEqual(results.map((r) => r.propertyId), ['fixture_lagos_marina']);
    const property = results[0];
    assert.equal(property.isFixture, true);
    assert.deepEqual(property.rooms.map((room) => room.roomTypeId), ['standard_double', 'family_room'].filter((id) => property.rooms.some((r) => r.roomTypeId === id)));
    assert.equal(property.fromTotalMinor, 8_500_000 * 3);
  });

  test('a room with too few rooms left is shown as sold out and is not counted in the lowest price', () => {
    const availability = fullAvailability();
    availability.set('fixture_lagos_marina|standard_double', 0);
    const result = buildPropertyResult(propertiesIn('lagos')[0], stayInput(), availability)!;
    const standard = result.rooms.find((r) => r.roomTypeId === 'standard_double')!;
    assert.equal(standard.available, false);
    assert.equal(standard.reason, 'sold_out');
    assert.equal(result.fromTotalMinor, 13_000_000 * 3, 'the family room is now the cheapest bookable room');
  });

  test('when no room is bookable the property has no price', () => {
    const availability = new Map<string, number>();
    const result = buildPropertyResult(propertiesIn('lagos')[0], stayInput(), availability)!;
    assert.equal(result.fromTotalMinor, null);
    assert.ok(result.rooms.every((room) => !room.available));
  });

  test('a group that fits no room in the destination gets no results', () => {
    assert.deepEqual(buildSearchResults(stayInput({ adults: 8, rooms: 1 }), fullAvailability()), []);
  });

  test('filters and sorts are applied to the same results the server returns', () => {
    const results = [
      ...buildSearchResults(stayInput({ destinationId: 'london', adults: 1 }), fullAvailability()),
      ...buildSearchResults(stayInput(), fullAvailability()),
    ];
    assert.equal(results.length, 2);
    const byPrice = sortHotelResults(results, 'price');
    assert.ok(byPrice[0].fromTotalMinor! <= byPrice[1].fromTotalMinor!, 'cheapest first');
    assert.equal(sortHotelResults(results, 'stars')[0].starRating, 4);
    assert.equal(sortHotelResults(results, 'name')[0].name, 'Fixture Lagos Marina Hotel');
    assert.deepEqual(filterHotelResults(results, { amenities: ['Pool'] }).map((r) => r.propertyId), ['fixture_lagos_marina']);
    assert.equal(filterHotelResults(results, { currency: 'NGN', maxTotalMinor: 1 }).length, 0);
    assert.ok(amenitiesIn(results).includes('Breakfast room'));
  });

  test('a property with nothing bookable is last when sorting by price, and removed by availableOnly', () => {
    const availability = fullAvailability();
    availability.set('fixture_lagos_marina|standard_double', 0);
    availability.set('fixture_lagos_marina|family_room', 0);
    const lagos = buildSearchResults(stayInput(), availability);
    const london = buildSearchResults(stayInput({ destinationId: 'london', adults: 1 }), fullAvailability());
    const both = [...lagos, ...london];
    assert.equal(sortHotelResults(both, 'price').at(-1)!.propertyId, 'fixture_lagos_marina');
    assert.equal(filterHotelResults(both, { availableOnly: true }).length, 1);
  });
});
