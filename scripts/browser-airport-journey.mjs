// Browser check of airport search in the real GO flight search, on the full published airport catalogue.
//   Part 1: the airport picker, typed by a customer, for every region: codes, names, municipalities, cities, countries.
//   Part 2: real flight searches between airports on several continents. Each search must complete with an honest answer
//           (fares, or "no flights" where the development fixture has no route). Nothing here claims coverage of fares.
//
// Requires the services started by scripts/run-flight-journey.sh, with the full airport catalogue published.
// Set GO_SCREENSHOT_DIR to keep screenshots.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB = process.env.GO_WEB_URL ?? 'http://localhost:4173';
const failures = [];
const report = { pickerChecks: 0, searches: [] };

function check(condition, message) {
  if (condition) {
    console.log(`PASS ${message}`);
  } else {
    failures.push(message);
    console.log(`FAIL ${message}`);
  }
}

// The three checks a customer would notice: the right airport is offered first, the expected airports are in the list,
// and a wrong one is absent. `expectFirst` may be null when only membership matters.
const PICKER_CASES = [
  // Africa
  { q: 'Nairobi', first: 'NBO', has: ['NBO'], region: 'Africa' },
  // Where a city has several large airports the source names no primary one, so each is offered (ordered by code).
  { q: 'Johannesburg', has: ['JNB', 'HLA'], region: 'Africa' },
  { q: 'Accra', first: 'ACC', has: ['ACC'], region: 'Africa' },
  { q: 'Nigeria', has: ['LOS', 'ABV', 'KAN', 'PHC'], region: 'Africa' },
  { q: 'ABV', first: 'ABV', has: ['ABV'], region: 'Africa' },
  // Europe
  { q: 'Frankfurt', first: 'FRA', has: ['FRA'], region: 'Europe' },
  { q: 'FRA', first: 'FRA', has: ['FRA'], lacks: ['CDG'], region: 'Europe' },
  { q: 'Paris', has: ['CDG', 'ORY'], region: 'Europe' },
  { q: 'London', has: ['LHR'], region: 'Europe' },
  // Asia
  { q: 'Tokyo', first: 'HND', has: ['HND'], region: 'Asia' },
  { q: 'Narita', has: ['NRT'], region: 'Asia' },
  { q: 'Singapore', first: 'SIN', has: ['SIN'], region: 'Asia' },
  { q: 'New Delhi', first: 'DEL', has: ['DEL'], region: 'Asia' },
  // North America
  { q: 'New York', first: 'JFK', has: ['JFK'], region: 'North America' },
  { q: 'Toronto', first: 'YYZ', has: ['YYZ'], region: 'North America' },
  { q: 'Los Angeles', first: 'LAX', has: ['LAX'], region: 'North America' },
  // South America
  { q: 'São Paulo', has: ['GRU', 'CGH'], region: 'South America' },
  { q: 'Lima', first: 'LIM', has: ['LIM'], region: 'South America' },
  { q: 'Buenos Aires', has: ['EZE', 'AEP'], region: 'South America' },
  // Oceania
  { q: 'Sydney', first: 'SYD', has: ['SYD'], region: 'Oceania' },
  { q: 'Melbourne', first: 'MEL', has: ['MEL'], region: 'Oceania' },
  { q: 'Fiji', first: 'NAN', has: ['NAN'], region: 'Oceania' },
  // Refusals of the picker: never offered
  { q: 'SPQ', has: [], lacks: ['SPQ'], region: 'not a destination' },
];

const SEARCH_PAIRS = [
  { from: 'LOS', to: 'LHR', expect: 'fares' }, // Africa to Europe: the development fixture prices this route
  { from: 'NBO', to: 'FRA', expect: 'honest' }, // East Africa to Europe: no fixture route, so no fares are invented
  { from: 'JFK', to: 'SYD', expect: 'honest' }, // North America to Oceania
  { from: 'GRU', to: 'SIN', expect: 'honest' }, // South America to Asia
  { from: 'DEL', to: 'MEL', expect: 'honest' }, // Asia to Oceania
];

async function waitForStatus(page, id) {
  // The picker says "Searching…" while a request is pending. Wait until that line is gone.
  await page.waitForFunction((statusId) => {
    const status = document.getElementById(statusId);
    return status && !status.textContent.startsWith('Searching');
  }, id, { timeout: 15000 });
}

async function optionsFor(page, query) {
  await page.fill('#from', '');
  await page.fill('#from', query);
  await page.waitForTimeout(300);
  await waitForStatus(page, 'from-status');
  return page.$$eval('#from-options li', (items) => items.map((item) => item.textContent));
}

function codeOf(text) {
  const match = /\(([A-Z]{3})\)/.exec(text ?? '');
  return match ? match[1] : null;
}

async function pickerPart(browser) {
  console.log('\n== Part 1: airport picker ==');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(`${WEB}/index.html#/search`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#from');

  for (const item of PICKER_CASES) {
    const texts = await optionsFor(page, item.q);
    const codes = texts.map(codeOf).filter(Boolean);
    report.pickerChecks += 1;
    if (item.first) {
      check(codes[0] === item.first, `${item.region}: "${item.q}" offers ${item.first} first (got ${codes.slice(0, 3).join(', ') || 'nothing'})`);
    }
    for (const code of item.has ?? []) {
      check(codes.includes(code), `${item.region}: "${item.q}" offers ${code}`);
    }
    for (const code of item.lacks ?? []) {
      check(!codes.includes(code), `${item.region}: "${item.q}" does not offer ${code}`);
    }
  }

  // The page says how many matches there are, and shows only part of a long list. It never hides the rest silently.
  const broad = await optionsFor(page, 'a');
  const status = await page.textContent('#from-status');
  check(broad.length > 0 && /^Showing \d+ of [\d,]+ matches/.test(status ?? ''), `broad text shows the count, not a silent cap (${status})`);
  check(broad.length <= 20, `broad text lists at most 20 options (${broad.length})`);

  // Choosing an option with the mouse writes the chosen airport's label and code.
  await optionsFor(page, 'Frankfurt');
  await page.click('#from-options li:first-child');
  check((await page.inputValue('#from')) === 'Frankfurt am Main (FRA)', 'choosing Frankfurt writes "Frankfurt am Main (FRA)" into the field');
  check((await page.getAttribute('#from', 'data-iata')) === 'FRA', 'the chosen airport is recorded as FRA');

  check(problems.length === 0, `picker: no page errors${problems.length ? ` (${problems.join(' | ')})` : ''}`);
  await context.close();
}

async function searchPart(browser) {
  console.log('\n== Part 2: real flight searches across regions ==');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const depart = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC' }).format(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));

  for (const pair of SEARCH_PAIRS) {
    const responsePromise = page.waitForResponse((response) => response.url().includes('/api/flights/search'), { timeout: 90000 });
    await page.goto(`${WEB}/index.html#/search?trip=one_way&from=${pair.from}&to=${pair.to}&depart=${depart}&adults=1&cabin=economy&currency=USD`, { waitUntil: 'domcontentloaded' });
    const response = await responsePromise;
    const body = await response.json().catch(() => null);
    const status = body?.status ?? 'unreadable';
    report.searches.push({ route: `${pair.from}-${pair.to}`, http: response.status(), status, offers: body?.offers?.length ?? 0 });
    check(response.status() === 200 && ['ok', 'empty'].includes(status), `search ${pair.from} to ${pair.to} completes honestly (HTTP ${response.status()}, ${status})`);
    await page.waitForFunction(() => document.body.innerText.trim().length > 0, null, { timeout: 15000 });
    if (pair.expect === 'fares') {
      check(status === 'ok' && (body?.offers?.length ?? 0) > 0, `${pair.from} to ${pair.to} returns fixture fares (${body?.offers?.length ?? 0})`);
    } else {
      check(status !== 'unavailable', `${pair.from} to ${pair.to} is not reported as unavailable`);
    }
  }
  check(problems.length === 0, `search: no page errors${problems.length ? ` (${problems.join(' | ')})` : ''}`);
  await context.close();
}

const browser = await chromium.launch();
try {
  await pickerPart(browser);
  await searchPart(browser);
} finally {
  await browser.close();
}

console.log(`\nSearch summary: ${JSON.stringify(report.searches)}`);
console.log(`Picker checks: ${report.pickerChecks} airport queries`);
if (failures.length > 0) {
  console.log(`\nbrowser-airport-journey: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nbrowser-airport-journey: all checks passed');
