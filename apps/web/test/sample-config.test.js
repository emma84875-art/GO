// Sample inventory is a build-time choice. These tests cover the setting parser, the generated config for each mode,
// and the API layer with sample mode on and off. Sample mode must never become live data, and a disabled build must
// show nothing simulated and refuse every booking.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { build, sampleInventoryFor } from '../../../scripts/build-web.mjs';
import config from '../src/config.js';
import { ApiError } from '../src/js/api-client.js';

describe('GO_SAMPLE_INVENTORY setting', () => {
  it('keeps the source value when unset or blank', () => {
    assert.deepEqual(sampleInventoryFor({}, true), { value: true });
    assert.deepEqual(sampleInventoryFor({}, false), { value: false });
    assert.deepEqual(sampleInventoryFor({ GO_SAMPLE_INVENTORY: '  ' }, true), { value: true });
  });

  it('enables sample inventory for 1, true or on, in any case', () => {
    for (const value of ['1', 'true', 'ON', ' True ']) {
      assert.deepEqual(sampleInventoryFor({ GO_SAMPLE_INVENTORY: value }, false), { value: true }, value);
    }
  });

  it('disables sample inventory for 0, false or off, whatever the source says', () => {
    for (const value of ['0', 'false', 'OFF']) {
      assert.deepEqual(sampleInventoryFor({ GO_SAMPLE_INVENTORY: value }, true), { value: false }, value);
    }
  });

  it('refuses any other value instead of guessing', () => {
    const result = sampleInventoryFor({ GO_SAMPLE_INVENTORY: 'maybe' }, true);
    assert.equal(result.value, undefined);
    assert.match(result.error, /GO_SAMPLE_INVENTORY must be/);
  });
});

describe('built output for each sample mode', () => {
  const outputFor = (env) => {
    const dir = mkdtempSync(join(tmpdir(), 'go-web-'));
    return { dir, out: join(dir, 'dist') };
  };

  it('a build with sample inventory on writes SAMPLE_INVENTORY true and no live API address', async () => {
    const { out } = outputFor();
    assert.equal(await build({ GO_SAMPLE_INVENTORY: '1' }, out), 0);
    const text = readFileSync(join(out, 'config.js'), 'utf8');
    assert.match(text, /"SAMPLE_INVENTORY": true/);
    assert.match(text, /"API_BASE_URL": null/);
    assert.match(text, /"DEVELOPMENT_JOURNEY": false/);
    assert.match(text, /on: labelled simulated data, never live/);
  });

  it('a build with sample inventory off writes SAMPLE_INVENTORY false and says so', async () => {
    const { out } = outputFor();
    assert.equal(await build({ GO_SAMPLE_INVENTORY: '0' }, out), 0);
    const text = readFileSync(join(out, 'config.js'), 'utf8');
    assert.match(text, /"SAMPLE_INVENTORY": false/);
    assert.match(text, /"API_BASE_URL": null/);
    assert.match(text, /off: sample data is not shown/);
  });

  it('an invalid value writes nothing', async () => {
    const { out } = outputFor();
    assert.equal(await build({ GO_SAMPLE_INVENTORY: 'yes please' }, out), 1);
    assert.equal(existsSync(join(out, 'config.js')), false);
    assert.equal(existsSync(join(out, 'index.html')), false);
  });
});

// The API module reads the flag when it loads, so each mode is loaded as its own module instance.
async function apiWithSample(value) {
  const saved = config.SAMPLE_INVENTORY;
  config.SAMPLE_INVENTORY = value;
  try {
    return (await import(`../src/js/api.js?sample=${String(value)}`)).api;
  } finally {
    config.SAMPLE_INVENTORY = saved;
  }
}

describe('API layer with sample mode on and off', () => {
  it('sample on: hotel destinations and airports come from the labelled sample data', async () => {
    const api = await apiWithSample(true);
    const destinations = await api.hotelDestinations();
    assert.ok(Array.isArray(destinations) ? destinations.length > 0 : Object.keys(destinations ?? {}).length > 0);
    const airports = await api.searchAirports('lag');
    assert.ok(JSON.stringify(airports).includes('LOS'), 'expected the sample Lagos airport');
  });

  it('sample off: nothing simulated is returned, and every call says the service is not connected', async () => {
    const api = await apiWithSample(false);
    await assert.rejects(api.hotelDestinations(), (error) => error instanceof ApiError && error.code === 'not_connected');
    await assert.rejects(api.searchAirports('lag'), (error) => error instanceof ApiError && error.code === 'not_connected');
  });

  it('in both modes a booking is refused and nothing is created', async () => {
    for (const value of [true, false]) {
      const api = await apiWithSample(value);
      await assert.rejects(api.createHotelBooking({}));
      await assert.rejects(api.createCarBooking({}));
    }
  });
});
