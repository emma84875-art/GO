// End-to-end browser test of the development flight journey through the real GO web app:
// search -> results -> select fare -> traveller details -> quote review (15-minute hold) -> booking -> trip -> trips.
//
// It runs twice: on a desktop viewport and on a phone-sized viewport. It checks that every step renders, that the
// page never scrolls sideways, that the requests go to the real API (the booking id on the page is the one the API
// returned), and that the copy says what GO has not done (no payment, no airline confirmation, no tickets).
//
// Requires the services started by scripts/run-flight-journey.sh. Set GO_SCREENSHOT_DIR to keep screenshots.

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

// Departure 30 days from today in Lagos, so the fixture fares are in the future and inside the search window.
function departureDate() {
  const later = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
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

  // 1. Search form: an empty search is refused with a summary, not sent.
  await page.goto(`${WEB}/#/search`);
  await page.getByRole('button', { name: 'Search flights' }).click();
  check(await page.locator('#form-errors').isVisible(), `${label}: empty search shows the error summary`);

  // 2. A valid one-way search, two adults.
  await page.fill('#from', 'LOS');
  await page.fill('#to', 'LHR');
  await page.fill('#depart', departureDate());
  await page.fill('#adults', '2');
  await page.getByRole('button', { name: 'Search flights' }).click();

  // 3. Results come from the search service. The fixture label says what they are.
  const select = page.getByRole('button', { name: 'Select this fare' }).first();
  await select.waitFor({ timeout: 90000 });
  check(await page.getByText('Development fixture. These are not real flights.').isVisible(), `${label}: results are labelled as development fixtures`);
  await noHorizontalScroll(page, `${label} results`);
  await shot(page, label, '1-results');

  // 4. Choose a fare, then enter the two travellers.
  await select.click();
  await page.waitForURL(/#\/flights\/passengers/);
  await page.getByRole('heading', { name: 'Traveller details' }).waitFor();
  for (const [index, name] of [[1, 'Ada'], [2, 'Tunde']]) {
    await page.fill(`#p${index}-first`, name);
    await page.fill(`#p${index}-last`, 'Okafor');
    await page.fill(`#p${index}-dob`, '1985-06-15');
  }
  await noHorizontalScroll(page, `${label} travellers`);
  await shot(page, label, '2-travellers');
  await page.getByRole('button', { name: 'Review this fare' }).click();

  // 5. Review: signing in is required to hold the price. The development sign-in is offered only in this build.
  const quoteResponse = page.waitForResponse((r) => r.url().startsWith(`${API}/api/flights/quotes`) && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Use development sign-in' }).click();
  await page.getByRole('heading', { name: 'Price held for 15 minutes' }).waitFor({ timeout: 30000 });
  const quote = await (await quoteResponse).json();
  check(quote?.quote?.status === 'held', `${label}: the API returned a held quote`);
  const review = await page.locator('#app').innerText();
  check(review.includes('GO service fee'), `${label}: review shows the price breakdown`);
  check(review.includes('Not confirmed by the airline'), `${label}: taxes are shown as not confirmed`);
  check(review.toLowerCase().includes('development fixture'), `${label}: review says the fare is a development fixture`);
  check(review.includes('Nothing is paid'), `${label}: review says nothing is paid`);
  await noHorizontalScroll(page, `${label} review`);
  await shot(page, label, '3-review');

  // 6. Create the booking. The page must show the booking id the API returned.
  const bookingResponse = page.waitForResponse((r) => r.url() === `${API}/api/flights/bookings` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create booking' }).click();
  const booking = await (await bookingResponse).json();
  await page.waitForURL(/#\/trip\?id=/);
  const shownId = new URL(page.url().replace('#', '')).searchParams.get('id');
  check(booking?.booking?.status === 'quoted', `${label}: the API created a booking in the quoted state`);
  check(shownId === booking?.booking?.id, `${label}: the trip page shows the booking id the API returned`);
  await page.getByRole('heading', { name: 'Price held', exact: true }).waitFor();
  const trip = await page.locator('#app').innerText();
  check(trip.includes('No payment taken'), `${label}: trip says no payment was taken`);
  check(trip.includes('Not confirmed by the airline'), `${label}: trip says the airline has not confirmed`);
  check(trip.includes('No tickets issued'), `${label}: trip says no tickets were issued`);
  check(trip.includes('Ada Okafor') && trip.includes('Tunde Okafor'), `${label}: trip lists both travellers`);
  await noHorizontalScroll(page, `${label} trip`);
  await shot(page, label, '4-trip');

  // 7. Trips lists the booking.
  await page.getByRole('link', { name: 'Trips', exact: true }).click();
  await page.locator('.trip-card').first().waitFor();
  const cards = await page.locator('.trip-card').count();
  check(cards >= 1, `${label}: trips lists at least one booking (${cards})`);
  await noHorizontalScroll(page, `${label} trips`);
  await shot(page, label, '5-trips');

  // 7b. Cancel the held booking from its own trip page. Nothing is paid, so the status becomes cancelled.
  await page.evaluate((id) => { location.hash = `#/trip?id=${id}`; }, booking.booking.id);
  await page.getByRole('heading', { name: 'Price held', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel this price hold' }).click();
  const cancelResponse = page.waitForResponse((r) => r.url() === `${API}/api/flights/bookings/cancel` && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  const cancelled = await cancelResponse;
  check(cancelled.status() === 200, `${label}: the API cancelled the held booking`);
  await page.getByRole('heading', { name: 'Price hold cancelled', exact: true }).waitFor();
  const afterCancel = await page.locator('#app').innerText();
  check(afterCancel.includes('Nothing was paid'), `${label}: cancelled booking says nothing was paid`);
  check(afterCancel.includes('No payment taken') && afterCancel.includes('No tickets issued'), `${label}: cancelled booking still shows no payment and no tickets`);
  await shot(page, label, '6-cancelled');

  // 8. Requests went to the API, and only to the API.
  const need = [
    ['POST', '/api/dev/session', 200],
    ['POST', '/api/flights/quotes', 201],
    ['POST', '/api/flights/bookings', 201],
    ['GET', '/api/trips', 200],
    ['POST', '/api/flights/bookings/cancel', 200],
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
  console.log(`\nbrowser-flight-journey: ${failures.length} check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\nbrowser-flight-journey: all checks passed');
}
