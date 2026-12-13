// End-to-end browser test of the development hotel journey through the real GO web app:
// search -> filter and sort -> property -> room -> lead guest -> quote review (15-minute hold) -> booking -> trip -> trips -> cancel.
//
// It runs twice: on a desktop viewport and on a phone-sized viewport. It checks that every step renders, that the page
// never scrolls sideways, that the requests go to the real API (the booking id on the page is the one the API returned),
// that every hotel is labelled as a development fixture, and that the copy says what GO has not done (no payment, no
// hotel confirmation, no live rates).
//
// Requires the services started by scripts/run-flight-journey.sh (which also starts the API with HOTEL_CATALOGUE=fixture).
// Set GO_SCREENSHOT_DIR to keep screenshots.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB = process.env.GO_WEB_URL ?? 'http://localhost:4173';
const API = process.env.GO_API_URL ?? 'http://localhost:3002';
const SHOTS = process.env.GO_SCREENSHOT_DIR ?? null;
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
  await page.screenshot({ path: join(SHOTS, `${label}-${name}.png`), fullPage: true });
}

// Words that would claim live supplier inventory or a confirmed booking. None may appear on a hotel page.
const FORBIDDEN = [/live (rate|rates|availability|inventory)s?(?! hotel)/i, /booking confirmed/i, /your room is confirmed/i, /payment (received|complete|taken successfully)/i];

async function journey(browser, label, viewport) {
  console.log(`\n== ${label} (${viewport.width}x${viewport.height}) ==`);
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const apiCalls = [];
  const problems = [];
  page.on('response', (response) => {
    if (response.url().startsWith(API)) {
      apiCalls.push({ method: response.request().method(), path: new URL(response.url()).pathname, status: response.status() });
    }
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !(message.location().url ?? '').endsWith('favicon.ico')) problems.push(message.text());
  });
  const forbiddenIn = async (stage) => {
    const text = await page.locator('#app').innerText();
    const hits = FORBIDDEN.filter((pattern) => pattern.test(text)).map(String);
    check(hits.length === 0, `${label} ${stage}: no claim of live rates, confirmation or payment${hits.length ? ` (${hits.join(', ')})` : ''}`);
  };

  // 1. The search form refuses an empty search with a summary, and sends nothing.
  await page.goto(`${WEB}/#/hotels`);
  await page.getByRole('button', { name: 'Search hotels' }).click();
  check(await page.locator('#stay-errors').isVisible(), `${label}: empty hotel search shows the error summary`);
  check(apiCalls.every((c) => c.path !== '/api/hotels/search'), `${label}: an invalid search is not sent`);

  // 2. A valid search: a destination, two nights, two adults.
  await page.selectOption('#stay-destination', 'lagos');
  await page.fill('#stay-checkin', lagosDate(30));
  await page.fill('#stay-checkout', lagosDate(32));
  await page.getByRole('button', { name: 'Search hotels' }).click();

  // 3. Results from the API, each one labelled as a development fixture.
  const firstCard = page.locator('.hotel-card').first();
  await firstCard.waitFor({ timeout: 30000 });
  const results = await page.locator('.hotel-card').count();
  check(results >= 1 && (await page.locator('.hotel-card', { hasText: 'Lagos Marina Hotel' }).count()) >= 1, `${label}: search shows the Lagos fixture hotel (${results})`);
  const labelled = await page.locator('.hotel-card .flag', { hasText: 'Development fixture' }).count();
  check(labelled === results, `${label}: every hotel result is labelled as a development fixture`);
  const notice = await page.locator('#app').innerText();
  check(notice.includes('not live hotel inventory'), `${label}: results say they are not live hotel inventory`);
  await forbiddenIn('results');
  await noHorizontalScroll(page, `${label} results`);
  await shot(page, `hotel-${label}`, '1-results');

  // 4. Sort and filter change the URL and the list.
  await page.selectOption('#filter-sort', 'stars');
  await page.waitForURL(/sort=stars/);
  check(new URL(page.url().replace('#', 'http://x')).searchParams.get('sort') === 'stars', `${label}: sort by stars is kept in the URL`);
  await page.check('#filter-available');
  await page.waitForURL(/availableOnly=1/);
  await page.locator('.hotel-card').first().waitFor({ timeout: 30000 });
  const afterFilter = await page.locator('.hotel-card').count();
  check(afterFilter >= 1, `${label}: the available-only filter leaves at least one hotel (${afterFilter})`);
  await page.uncheck('#filter-available');
  await page.selectOption('#filter-sort', 'price');
  await noHorizontalScroll(page, `${label} filtered results`);

  // 5. The property page lists its rooms, and a room is chosen.
  await page.locator('.hotel-card a').first().click();
  await page.locator('.room-option').first().waitFor({ timeout: 30000 });
  const propertyText = await page.locator('#app').innerText();
  check(propertyText.includes('Development fixture'), `${label}: property page is labelled as a development fixture`);
  check(propertyText.includes('Check-in') && propertyText.includes('Cancellation'), `${label}: property page shows check-in and cancellation`);
  await forbiddenIn('property');
  await noHorizontalScroll(page, `${label} property`);
  await shot(page, `hotel-${label}`, '2-property');
  await page.getByRole('button', { name: /^Choose / }).first().click();

  // 6. The lead guest: a name is required, then the review.
  await page.getByRole('heading', { name: 'Lead guest' }).waitFor();
  await page.getByRole('button', { name: 'Review this room' }).click();
  check(await page.locator('.field-error').isVisible(), `${label}: an empty lead guest name is refused on the page`);
  await page.fill('#guest-first', 'Ada');
  await page.fill('#guest-last', 'Okafor');
  await noHorizontalScroll(page, `${label} guest`);
  await page.getByRole('button', { name: 'Review this room' }).click();

  // 7. Review: a sign-in is required to hold the room. The development sign-in is offered only in this build.
  await page.getByRole('heading', { name: 'Review your room' }).waitFor();
  const quoteResponse = page.waitForResponse((r) => r.url() === `${API}/api/hotels/quotes` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Use development sign-in' }).click();
  await page.getByRole('heading', { name: 'Room held for 15 minutes' }).waitFor({ timeout: 30000 });
  const quote = await (await quoteResponse).json();
  check(quote?.quote?.status === 'held', `${label}: the API returned a held hotel quote`);
  const review = await page.locator('#app').innerText();
  check(review.includes('Price breakdown') && review.includes('Total:'), `${label}: review shows the price breakdown and total`);
  check(review.includes('Cancellation'), `${label}: review shows the cancellation policy`);
  check(review.toLowerCase().includes('development fixture'), `${label}: review says the room is a development fixture`);
  check(review.includes('Nothing is paid'), `${label}: review says nothing is paid`);
  check(review.includes('Ada Okafor'), `${label}: review shows the lead guest`);
  await forbiddenIn('review');
  await noHorizontalScroll(page, `${label} review`);
  await shot(page, `hotel-${label}`, '3-review');

  // 8. Booking: the page shows the booking id the API returned.
  const bookingResponse = page.waitForResponse((r) => r.url() === `${API}/api/hotels/bookings` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Book this room' }).click();
  const booking = await (await bookingResponse).json();
  await page.waitForURL(/#\/trip\?id=/);
  const shownId = new URL(page.url().replace('#', 'http://x')).searchParams.get('id');
  check(booking?.booking?.status === 'quoted', `${label}: the API created a hotel booking in the quoted state`);
  check(shownId === booking?.booking?.id, `${label}: the trip page shows the booking id the API returned`);
  await page.getByRole('heading', { name: 'Room held', exact: true }).waitFor();
  const trip = await page.locator('#app').innerText();
  check(trip.includes('No payment taken'), `${label}: hotel trip says no payment was taken`);
  check(trip.includes('Not confirmed by the hotel'), `${label}: hotel trip says the hotel has not confirmed`);
  check(trip.includes('Development fixture') || trip.toLowerCase().includes('development fixture'), `${label}: hotel trip is labelled as a development fixture`);
  check(trip.includes('Ada Okafor'), `${label}: hotel trip shows the lead guest`);
  await forbiddenIn('trip');
  await noHorizontalScroll(page, `${label} trip`);
  await shot(page, `hotel-${label}`, '4-trip');

  // 9. Trips lists the hotel booking.
  await page.getByRole('link', { name: 'Trips', exact: true }).click();
  await page.locator('.hotel-trip-card').first().waitFor();
  check((await page.locator('.hotel-trip-card').count()) >= 1, `${label}: trips lists the hotel booking`);
  await noHorizontalScroll(page, `${label} trips`);
  await shot(page, `hotel-${label}`, '5-trips');

  // 10. Cancel the held room from its trip page. Nothing is paid, so it becomes cancelled.
  await page.evaluate((id) => { location.hash = `#/trip?id=${id}`; }, booking.booking.id);
  await page.getByRole('heading', { name: 'Room held', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel this room hold' }).click();
  const cancelResponse = page.waitForResponse((r) => r.url() === `${API}/api/hotels/bookings/cancel` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  check((await cancelResponse).status() === 200, `${label}: the API cancelled the held hotel booking`);
  await page.getByRole('heading', { name: 'Room hold cancelled', exact: true }).waitFor();
  const afterCancel = await page.locator('#app').innerText();
  check(afterCancel.includes('Nothing was paid') || afterCancel.includes('No payment taken'), `${label}: cancelled hotel booking says nothing was paid`);
  await shot(page, `hotel-${label}`, '6-cancelled');

  // 11. The requests went to the API, and only to the API.
  const need = [
    ['GET', '/api/hotels/search', 200],
    ['GET', '/api/hotels/property', 200],
    ['POST', '/api/dev/session', 200],
    ['POST', '/api/hotels/quotes', 201],
    ['POST', '/api/hotels/bookings', 201],
    ['POST', '/api/hotels/bookings/cancel', 200],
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
  console.log(`\nbrowser-hotel-journey: ${failures.length} check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\nbrowser-hotel-journey: all checks passed');
}
