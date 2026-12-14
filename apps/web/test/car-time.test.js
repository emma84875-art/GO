// Branch-local time text. The browser formats the times the API sends; it must not convert them, so these tests run the
// formatter under two different viewer zones and expect identical text.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { branchTimeText, calendarDate, holdEndsText } from '../src/js/car-time.js';

describe('branch-local time text', () => {
  test('shows the branch clock time exactly as the API sent it', () => {
    const lagos = { date: '2027-01-15', time: '10:00', timeZone: 'Africa/Lagos' };
    assert.equal(branchTimeText(lagos), 'Fri 15 Jan 2027, 10:00 local branch time');
  });

  test('London winter and summer times keep their wall clock time', () => {
    assert.equal(branchTimeText({ date: '2027-01-10', time: '10:00', timeZone: 'Europe/London' }), 'Sun 10 Jan 2027, 10:00 local branch time');
    assert.equal(branchTimeText({ date: '2027-07-10', time: '10:00', timeZone: 'Europe/London' }), 'Sat 10 Jul 2027, 10:00 local branch time');
  });

  test('a calendar date does not move with the viewer zone', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Kiritimati';
      const east = calendarDate('2027-03-28');
      process.env.TZ = 'America/Los_Angeles';
      const west = calendarDate('2027-03-28');
      assert.equal(east, west);
      assert.equal(east, 'Sun 28 Mar 2027');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  test('a missing local time gives no text rather than a guessed one', () => {
    assert.equal(branchTimeText(null), '');
    assert.equal(holdEndsText(undefined), '');
  });

  test('a hold end names the pickup branch clock', () => {
    assert.equal(holdEndsText({ date: '2027-01-15', time: '10:15', timeZone: 'Africa/Lagos' }), '10:15 local branch time at the pickup branch');
  });
});
