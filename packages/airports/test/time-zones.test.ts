import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseZoneTab, singleZoneFor } from '../src/time-zones.ts';

const ZONE_TAB = [
  '# comment line',
  'NG\t+0627+00324\tAfrica/Lagos',
  'DE\t+5230+01322\tEurope/Berlin',
  'DE\t+4742+00847\tEurope/Busingen',
  'US\t+404251-0740023\tAmerica/New_York',
  'US\t+340308-1181434\tAmerica/Los_Angeles',
  'IN\t+2232+08822\tAsia/Kolkata',
  '',
].join('\n');

describe('time zones', () => {
  test('parses zone.tab coordinates and skips comments', () => {
    const zones = parseZoneTab(ZONE_TAB);
    assert.equal(zones.length, 6);
    assert.equal(zones[0].name, 'Africa/Lagos');
    assert.ok(Math.abs(zones[0].latitude - 6.45) < 0.01);
  });

  test('a country with one zone gets that zone', () => {
    assert.equal(singleZoneFor(parseZoneTab(ZONE_TAB), 'NG'), 'Africa/Lagos');
    assert.equal(singleZoneFor(parseZoneTab(ZONE_TAB), 'IN'), 'Asia/Kolkata');
  });

  test('Germany resolves to Berlin: the Busingen exclave is excluded', () => {
    assert.equal(singleZoneFor(parseZoneTab(ZONE_TAB), 'DE'), 'Europe/Berlin');
  });

  test('a country with several zones is left unknown rather than guessed', () => {
    assert.equal(singleZoneFor(parseZoneTab(ZONE_TAB), 'US'), null);
  });

  test('a country with no zone in the file is unknown', () => {
    assert.equal(singleZoneFor(parseZoneTab(ZONE_TAB), 'XK'), null);
  });

  test('a malformed zone.tab line stops the parse', () => {
    assert.throws(() => parseZoneTab('NG\tnot-a-coordinate\tAfrica/Lagos\n'));
  });
});
