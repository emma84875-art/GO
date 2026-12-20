// Branch-local times. Each case is a fixed local time at a fixed branch, so the result does not depend on when the test runs.
// The same cases appear in supabase/tests/car_local_times.sql, so the API and the database are checked against one table.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { instantOf, localDateTime } from '../src/local-time.ts';
import { LOCATIONS } from '../src/catalogue.ts';

const zone = (id: string) => LOCATIONS.find((item) => item.id === id)!.timeZone;

describe('branch time zones', () => {
  test('every fixture branch names a real IANA zone', () => {
    for (const location of LOCATIONS) {
      assert.doesNotThrow(() => new Intl.DateTimeFormat('en-GB', { timeZone: location.timeZone }), location.id);
    }
    assert.equal(zone('lagos_airport'), 'Africa/Lagos');
    assert.equal(zone('london_stpancras'), 'Europe/London');
  });
});

describe('local to instant', () => {
  test('Lagos has no clock change: 10:00 local is 09:00 UTC in January and July', () => {
    assert.equal(instantOf('2027-01-10', '10:00', 'Africa/Lagos'), '2027-01-10T09:00:00.000Z');
    assert.equal(instantOf('2027-07-10', '10:00', 'Africa/Lagos'), '2027-07-10T09:00:00.000Z');
  });

  test('London in winter (GMT): 10:00 local is 10:00 UTC', () => {
    assert.equal(instantOf('2027-01-10', '10:00', 'Europe/London'), '2027-01-10T10:00:00.000Z');
  });

  test('London in summer (BST): 10:00 local is 09:00 UTC', () => {
    assert.equal(instantOf('2027-07-10', '10:00', 'Europe/London'), '2027-07-10T09:00:00.000Z');
  });

  test('spring change (28 March 2027): 01:30 does not exist, so it is refused', () => {
    assert.equal(instantOf('2027-03-28', '01:30', 'Europe/London'), null);
  });

  test('spring change: the times either side of the gap are the ones they are', () => {
    assert.equal(instantOf('2027-03-28', '00:30', 'Europe/London'), '2027-03-28T00:30:00.000Z');
    assert.equal(instantOf('2027-03-28', '02:30', 'Europe/London'), '2027-03-28T01:30:00.000Z');
  });

  test('autumn change (31 October 2027): 01:30 occurs twice, so it is refused', () => {
    assert.equal(instantOf('2027-10-31', '01:30', 'Europe/London'), null);
  });

  test('autumn change: the times either side of the repeat are the ones they are', () => {
    assert.equal(instantOf('2027-10-31', '00:30', 'Europe/London'), '2027-10-30T23:30:00.000Z');
    assert.equal(instantOf('2027-10-31', '02:30', 'Europe/London'), '2027-10-31T02:30:00.000Z');
  });

  test('invalid values give no instant', () => {
    assert.equal(instantOf('2027-13-01', '10:00', 'Africa/Lagos'), null);
    assert.equal(instantOf('2027-01-10', 'ten', 'Africa/Lagos'), null);
    assert.equal(instantOf('2027-01-10', '10:00', 'No/Such_Zone'), null);
  });
});

describe('instant to local', () => {
  test('a valid local time round-trips to the same wall clock in its own branch', () => {
    const cases: Array<[string, string, string]> = [
      ['2027-01-10', '10:00', 'Africa/Lagos'],
      ['2027-01-10', '10:00', 'Europe/London'],
      ['2027-07-10', '10:00', 'Europe/London'],
      ['2027-03-28', '02:30', 'Europe/London'],
      ['2027-10-31', '02:30', 'Europe/London'],
    ];
    for (const [date, time, timeZone] of cases) {
      const instant = instantOf(date, time, timeZone);
      assert.notEqual(instant, null, `${date} ${time} ${timeZone}`);
      assert.deepEqual(localDateTime(instant!, timeZone), { date, time }, `${date} ${time} ${timeZone}`);
    }
  });

  test('the same instant reads differently at a branch in another zone', () => {
    const instant = instantOf('2027-07-10', '10:00', 'Europe/London')!;
    assert.deepEqual(localDateTime(instant, 'Africa/Lagos'), { date: '2027-07-10', time: '10:00' });
  });
});
