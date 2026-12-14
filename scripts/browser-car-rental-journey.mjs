// End-to-end browser test of the development car rental journey through the real GO web app:
// search -> filter and sort -> vehicle and terms -> drivers -> review (15-minute hold) -> booking -> trip -> trips -> cancel.
//
// It runs twice: on a desktop viewport and on a phone-sized viewport. It checks that every step renders, that the page
// never scrolls sideways, that the requests go to the real API, that every vehicle is labelled as a development fixture,
// that the copy says what GO has not done (no payment, no provider confirmation), and that driver details never appear in
// API response, in browser storage, or in the review and list pages.
//
// Requires the services started by scripts/run-flight-journey.sh (which also starts the API with CAR_RENTAL_CATALOGUE=fixture).
// Set GO_SCREENSHOT_DIR to keep screenshots.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB = process.env.GO_WEB_URL ?? 'http://localhost:4173';
const API = process.env.GO_API_URL ?? 'http://localhost:3002';
const SHOTS = process.env.GO_SCREENSHOT_DIR ?? null;
const LICENCE_NUMBER = 'NGLIC734915';
const LEAD = { first: 'Ada', last: 'Okafor', dob: '1990-05-01', licence: LICENCE_NUMBER, issued: '2015-01-01', expires: '2030-01-01' };
const failures = [];

function check(condition, message) {
  if (condition) {
    console.log(`PASS ${message}`);
  } else {
    failures.push(message);
    console.log(`FAIL ${message}`);
  }
}

// A date a number of days ahead, in Lagos time, as YYYY-MM-DD.
function lagosDate(days) {
  const later = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format(later);
}

async function noHorizontalScroll(page, stage) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, `${stage}: no horizontal scroll (overflow ${overflow}px)`);
}

async function shot(page, label, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `car-${label}-${name}.png`), fullPage: true });
}

// Words that would claim a live provider inventory, a confirmed vehicle or a payment. None may appear on a car page.
const FORBIDDEN = [/live (rate|rates|availability|inventory)s?/i, /booking confirmed/i, /vehicle is confirmed/i, /payment (received|complete|taken successfully)/i];

async function journey(browser, label, viewport) {
  console.log(`\n== ${label} (${viewport.width}x${viewport.height}) ==`);
  // The viewer is in New York, so any clock shown in the viewer's own zone or in UTC would be visibly wrong.
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
  const page = await context.newPage();
  const apiCalls = [];
  const bodies = [];
  const problems = [];
  page.on('response', async (response) => {
    if (!response.url().startsWith(API)) return;
    const path = new URL(response.url()).pathname;
    apiCalls.push({ method: response.request().method(), path, status: response.status() });
    try {
      bodies.push({ path, text: await response.text() });
    } catch {
      // A response without a body (for example a redirect) has nothing to check.
    }
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !(message.location().url ?? '').endsWith('favicon.ico')) problems.push(message.text());
  });
  const forbiddenIn = async (stage) => {
    const text = await page.locator('#app').innerText();
    const hits = FORBIDDEN.filter((pattern) => pattern.test(text)).map(String);
    check(hits.length === 0, `${label} ${stage}: no claim of live inventory, confirmation or payment${hits.length ? ` (${hits.join(', ')})` : ''}`);
  };

  // 1. The search form refuses an empty search and sends nothing.
  await page.goto(`${WEB}/#/car-rentals`);
  await page.getByRole('button', { name: 'Search vehicles' }).click();
  check(await page.locator('#car-location').evaluate((node) => node.validity.valid === false || node.value === ''), `${label}: an empty search has no pickup branch`);
  check(await page.locator('.field-error').isVisible(), `${label}: an empty search shows the error message`);
  check(apiCalls.every((c) => c.path !== '/api/car-rentals/search'), `${label}: an invalid search is not sent`);

  // 2. A valid search: Lagos airport, return to the same branch, three days.
  await page.selectOption('#car-location', 'lagos_airport');
  await page.fill('#car-pickup-date', lagosDate(30));
  await page.fill('#car-return-date', lagosDate(33));
  await page.getByRole('button', { name: 'Search vehicles' }).click();

  // 3. Results from the API, each one labelled as a development fixture.
  await page.locator('.car-card').first().waitFor({ timeout: 30000 });
  const results = await page.locator('.car-card').count();
  check(results >= 1, `${label}: search shows vehicles (${results})`);
  const labelled = await page.locator('.car-card .flag', { hasText: 'Development fixture' }).count();
  check(labelled === results, `${label}: every vehicle result is labelled as a development fixture`);
  const text = await page.locator('#app').innerText();
  check(text.includes('not live rental inventory'), `${label}: results say they are not live rental inventory`);
  await forbiddenIn('results');
  await noHorizontalScroll(page, `${label} results`);
  await shot(page, label, '1-results');

  // 4. Sort and filter change the URL and the list.
  await page.selectOption('#car-filter-sort', 'capacity');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.waitForFunction(() => location.hash.includes('sort=capacity'), null, { timeout: 30000 });
  check(new URL(page.url().replace('#', 'http://x')).searchParams.get('sort') === 'capacity', `${label}: sort by seats is kept in the URL`);
  // Wait for the re-rendered filter bar (not the previous page) before the next step.
  await page.locator('.car-results[data-sort="capacity"] .car-card').first().waitFor({ timeout: 30000 });
  await page.selectOption('#car-filter-transmission', 'automatic');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.waitForFunction(() => location.hash.includes('transmission=automatic'), null, { timeout: 30000 });
  await page.locator('.car-results[data-transmission="automatic"]').waitFor({ timeout: 30000 });
  const filtered = await page.locator('.car-results[data-transmission="automatic"] .car-card, .car-results[data-transmission="automatic"] .empty-state').count();
  check(filtered >= 1, `${label}: the transmission filter returns vehicles or an empty state`);
  await page.evaluate((query) => { location.hash = `#/car-rentals?${query}`; }, new URL(page.url().replace('#', 'http://x')).searchParams.toString().replace(/transmission=[^&]*/, 'transmission=any'));
  await page.locator('.car-results[data-transmission="any"] .car-card').first().waitFor({ timeout: 30000 });
  await noHorizontalScroll(page, `${label} filtered results`);

  // 5. The vehicle page shows its terms and the driver rules, from the API.
  await page.locator('.car-card a').first().click();
  await page.locator('.terms').waitFor({ timeout: 30000 });
  const vehicleText = await page.locator('#app').innerText();
  check(vehicleText.includes('Development fixture'), `${label}: vehicle page is labelled as a development fixture`);
  check(vehicleText.includes('Deposit') && vehicleText.includes('Excess') && vehicleText.includes('Mileage') && vehicleText.includes('Fuel'), `${label}: vehicle page shows deposit, excess, mileage and fuel`);
  check(vehicleText.includes('Who can drive') && vehicleText.includes('Minimum age'), `${label}: vehicle page shows the driver rules`);
  await forbiddenIn('vehicle');
  await noHorizontalScroll(page, `${label} vehicle`);
  await shot(page, label, '2-vehicle');
  if (viewport.width < 600) await page.check('#car-full-cover');
  await page.getByRole('button', { name: 'Choose this vehicle' }).click();

  // 6. Drivers: an empty form is refused on the page; the lead renter's details are then entered.
  await page.getByRole('heading', { name: 'Drivers' }).waitFor();
  await page.getByRole('button', { name: 'Review this vehicle' }).click();
  check(await page.locator('.field-error').isVisible(), `${label}: empty driver details are refused on the page`);
  await page.fill('#driver-1-firstName', LEAD.first);
  await page.fill('#driver-1-lastName', LEAD.last);
  await page.fill('#driver-1-dateOfBirth', LEAD.dob);
  await page.fill('#driver-1-licenceNumber', LEAD.licence);
  await page.selectOption('#driver-1-licenceCountry', 'NG');
  await page.fill('#driver-1-licenceIssuedOn', LEAD.issued);
  await page.fill('#driver-1-licenceExpiresOn', LEAD.expires);
  await noHorizontalScroll(page, `${label} drivers`);
  await shot(page, label, '3-drivers');
  await page.getByRole('button', { name: 'Review this vehicle' }).click();

  // 7. Review: the hold needs a sign-in. The development sign-in is offered only in this build.
  await page.getByRole('heading', { name: 'Review your vehicle' }).waitFor();
  const quoteResponse = page.waitForResponse((r) => r.url() === `${API}/api/car-rentals/quotes` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Use development sign-in' }).click();
  await page.getByRole('button', { name: 'Hold this vehicle' }).waitFor({ timeout: 30000 });
  const quoteReply = await quoteResponse;
  check(quoteReply.status() === 201, `${label}: the API created a car quote (${quoteReply.status()})`);
  const quote = await quoteReply.json();
  check(quote?.quote?.status === 'held', `${label}: the API returned a held car quote`);
  const review = await page.locator('#app').innerText();
  check(review.includes('Total') && review.includes('Held for 15 minutes'), `${label}: review shows the total and the 15-minute hold`);
  check(review.includes('10:00 local branch time'), `${label}: review shows the pickup in the branch's local time (10:00 at Lagos)`);
  check(review.includes('Hold ends at') && review.includes('local branch time at the pickup branch'), `${label}: review shows the hold end in branch time`);
  check(review.includes('Nothing is paid'), `${label}: review says nothing is paid`);
  check(!review.includes(LICENCE_NUMBER) && !review.includes(LEAD.dob), `${label}: review does not repeat the licence number or date of birth`);
  await forbiddenIn('review');
  await noHorizontalScroll(page, `${label} review`);
  await shot(page, label, '4-review');

  // 8. Booking: the trip page shows the booking id the API returned, and the lead renter to the owner.
  const bookingResponse = page.waitForResponse((r) => r.url() === `${API}/api/car-rentals/bookings` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Hold this vehicle' }).click();
  const booking = await (await bookingResponse).json();
  await page.waitForFunction(() => location.hash.startsWith('#/trip?id='), null, { timeout: 30000 });
  const shownId = new URL(page.url().replace('#', 'http://x')).searchParams.get('id');
  check(booking?.booking?.status === 'quoted', `${label}: the API created a car booking in the quoted state`);
  check(shownId === booking?.booking?.id, `${label}: the trip page shows the booking id the API returned`);
  await page.locator('.car-trip').waitFor({ timeout: 30000 });
  const trip = await page.locator('#app').innerText();
  check(trip.includes('Pickup') && trip.includes('10:00 local branch time'), `${label}: car trip shows the pickup in the branch's local time`);
  check(!/\b09:00\b/.test(trip), `${label}: car trip shows no UTC clock time for a 10:00 Lagos pickup`);
  check(trip.includes('No payment has been taken'), `${label}: car trip says no payment was taken`);
  check(trip.includes('not confirmed by a rental provider'), `${label}: car trip says the provider has not confirmed`);
  check(trip.includes('development fixture') || trip.includes('Development fixture'), `${label}: car trip is labelled as a development fixture`);
  check(trip.includes(`${LEAD.first} ${LEAD.last}`), `${label}: car trip shows the lead renter to its owner`);
  check(!trip.includes(LICENCE_NUMBER), `${label}: car trip does not show the licence number`);
  await forbiddenIn('trip');
  await noHorizontalScroll(page, `${label} trip`);
  await shot(page, label, '5-trip');

  // 9. Trips lists the car booking, without any driver name.
  await page.getByRole('link', { name: 'Trips', exact: true }).click();
  await page.locator('.car-trip-card').first().waitFor();
  check((await page.locator('.car-trip-card').count()) >= 1, `${label}: trips lists the car booking`);
  const list = await page.locator('#app').innerText();
  check(!list.includes(LEAD.last) && !list.includes(LICENCE_NUMBER), `${label}: trips list shows no driver name or licence`);
  await noHorizontalScroll(page, `${label} trips`);
  await shot(page, label, '6-trips');

  // 10. Cancel the held vehicle from its trip page. Nothing is paid, so the hold is released.
  await page.evaluate((id) => { location.hash = `#/trip?id=${id}`; }, booking.booking.id);
  await page.locator('.car-trip').waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Cancel this vehicle hold' }).click();
  const cancelResponse = page.waitForResponse((r) => r.url() === `${API}/api/car-rentals/bookings/cancel` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  check((await cancelResponse).status() === 200, `${label}: the API cancelled the held car booking`);
  await page.getByRole('heading', { name: 'Vehicle hold cancelled' }).waitFor();
  const afterCancel = await page.locator('#app').innerText();
  check(afterCancel.includes('Nothing was paid'), `${label}: cancelled car booking says nothing was paid`);
  await shot(page, label, '7-cancelled');

  // 11. Nothing personal was kept in browser storage, and no API response carried the licence number.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  check(!stored.includes(LEAD.last) && !stored.includes(LICENCE_NUMBER), `${label}: no driver details in browser storage`);
  const leaked = bodies.filter((b) => b.text.includes(LICENCE_NUMBER));
  check(leaked.length === 0, `${label}: the licence number is in no API response${leaked.length ? ` (${leaked.map((b) => b.path).join(', ')})` : ''}`);

  // 12. The requests went to the API, and only to the API.
  const need = [
    ['GET', '/api/car-rentals/locations', 200],
    ['GET', '/api/car-rentals/search', 200],
    ['GET', '/api/car-rentals/vehicle', 200],
    ['POST', '/api/dev/session', 200],
    ['POST', '/api/car-rentals/quotes', 201],
    ['POST', '/api/car-rentals/bookings', 201],
    ['POST', '/api/car-rentals/bookings/cancel', 200],
    ['GET', '/api/trips', 200],
  ];
  for (const [method, path, status] of need) {
    check(apiCalls.some((c) => c.method === method && c.path === path && c.status === status), `${label}: ${method} ${path} answered ${status}`);
  }
  check(problems.length === 0, `${label}: no page errors or console errors${problems.length ? ` (${problems.join(' | ')})` : ''}`);
  await context.close();
}

const browser = await chromium.launch();
try {
  await journey(browser, 'desktop', { width: 1280, height: 900 });
  await journey(browser, 'mobile', { width: 390, height: 844 });
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.log(`\nbrowser-car-rental-journey: ${failures.length} check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\nbrowser-car-rental-journey: all checks passed');
}
