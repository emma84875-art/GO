// Cruise views: search by departure port, date and length, sailing details with ports of call and cabin categories,
// and a review of the cabin price. Every sailing, cabin and availability label is simulated sample data. Each page
// says so, and nothing is reserved, paid or issued as a booking reference.

import { el } from './dom.js';
import config from '../config.js';
import { formatMoney } from '../vendor/packages/core/src/money.js';
import { todayInLagos } from './flight-logic.js';
import { CATALOGUE_BOOKING_REFUSAL, CRUISE_SAILINGS, SIMULATED_NOTICE } from './simulated-catalogue.js';
import {
  CRUISE_SORTS,
  DEFAULT_TRAVELLERS,
  NIGHT_BANDS,
  countWord,
  cruisePriceBreakdown,
  findById,
  findCabin,
  lowestCabinNaira,
  parseTravellers,
  searchCruises,
  validateCruiseSearch,
} from './holiday-cruise-logic.js';


// Shown in place of the catalogue when sample inventory is switched off in this build. Nothing is invented.
function catalogueUnavailable(heading) {
  return el('section', { class: 'journey-page' }, [
    el('h1', { text: heading }),
    notice('This service is not connected in this build. GO does not show prices or availability it cannot book. Nothing is booked.', 'warning'),
  ]);
}

// The review page's booking action. It always refuses, so the page can never imply a booking was made.
function bookingRefusal() {
  const outcome = el('div', { role: 'alert' });
  const button = el('button', {
    type: 'button',
    text: 'Confirm booking',
    onclick: () => outcome.replaceChildren(notice(CATALOGUE_BOOKING_REFUSAL, 'warning')),
  });
  return el('div', { class: 'booking-refusal' }, [button, outcome]);
}

function notice(text, kind = 'info') {
  return el('p', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status', text });
}

// A decorative-looking but described illustration. Images load from the site itself, so the CSP needs no change.
function productImage(file, alt, size = 'card') {
  if (!file) return null;
  return el('img', { class: `product-image ${size}`, src: `img/travel/${file}`, alt, width: '960', height: '540', loading: 'lazy' });
}

function link(href, text, extra = {}) {
  return el('a', { href, text, ...extra });
}

function money(kobo) {
  return formatMoney({ amountMinor: kobo, currency: 'NGN' });
}

function cruiseHash(path, params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined));
  const text = query.toString();
  return text ? `#/${path}?${text}` : `#/${path}`;
}

function missing(message, heading = 'Sailing not found') {
  return el('section', { class: 'journey-page cruise-page' }, [
    el('h1', { text: heading }),
    notice(message, 'warning'),
    el('p', {}, [link('#/cruises', 'Search cruises')]),
  ]);
}

export function viewCruiseSearch(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Cruises');
  const today = todayInLagos();
  const values = {
    port: params.port ?? '',
    start: params.start ?? '',
    nights: params.nights ?? 'any',
    sort: params.sort ?? 'price_asc',
  };
  const hasSearch = Boolean(params.port || params.start);

  const port = el('input', { id: 'cruise-port', name: 'port', type: 'text', autocomplete: 'off', value: values.port, required: true });
  const start = el('input', { id: 'cruise-start', name: 'start', type: 'date', min: today, value: values.start, required: true });
  const applyAtOnce = () => { if (port.value.trim() && start.value) form.requestSubmit(); };
  const nights = el('select', { id: 'cruise-nights', name: 'nights', onchange: applyAtOnce }, Object.entries(NIGHT_BANDS).map(([value, band]) =>
    el('option', { value, text: band.label, selected: value === values.nights })));
  const sort = el('select', { id: 'cruise-sort', name: 'sort', onchange: applyAtOnce }, Object.entries(CRUISE_SORTS).map(([value, label]) =>
    el('option', { value, text: label, selected: value === values.sort })));
  const errorSlot = el('div', { role: 'group', 'aria-label': 'Search problems' });

  const form = el('form', {
    class: 'cruise-search',
    novalidate: true,
    onsubmit: (event) => {
      event.preventDefault();
      const input = { port: port.value, start: start.value, nights: nights.value };
      const errors = validateCruiseSearch(input, today);
      errorSlot.replaceChildren();
      if (Object.keys(errors).length > 0) {
        for (const message of Object.values(errors)) {
          errorSlot.append(el('p', { class: 'field-error', text: message, role: 'alert' }));
        }
        return;
      }
      location.hash = cruiseHash('cruises', { port: port.value.trim(), start: start.value, nights: nights.value, sort: sort.value });
    },
  }, [
    el('div', { class: 'field' }, [el('label', { for: 'cruise-port', text: 'Departure port' }), port]),
    el('div', { class: 'field' }, [el('label', { for: 'cruise-start', text: 'Start date' }), start]),
    el('div', { class: 'field' }, [el('label', { for: 'cruise-nights', text: 'Trip length' }), nights]),
    el('div', { class: 'field' }, [el('label', { for: 'cruise-sort', text: 'Sort by' }), sort]),
    el('button', { type: 'submit', class: 'primary', text: 'Search cruises' }),
    errorSlot,
  ]);

  const page = el('section', { class: 'journey-page cruise-page' }, [
    el('h1', { text: 'Cruises' }),
    el('p', { class: 'help', text: 'Search by departure port, start date and trip length. Each sailing lists its ports of call and cabin categories.' }),
    notice(SIMULATED_NOTICE, 'warning'),
    form,
  ]);

  if (!hasSearch) return page;

  const results = searchCruises(CRUISE_SAILINGS, { port: values.port, nights: values.nights, sort: values.sort });
  page.append(el('h2', { text: `Sailings from ${values.port || 'any port'}` }));
  page.append(el('p', { class: 'help', text: `${countWord(results.length, 'sailing')}, starting ${values.start || 'on any date'}. Prices are per person from the lowest cabin, twin share.` }));

  if (results.length === 0) {
    page.append(notice(`No sample sailings depart from "${values.port}" in this trip length. Try a different port or trip length.`, 'warning'));
    return page;
  }

  page.append(el('ul', { class: 'cards cruise-results', 'aria-label': 'Cruise sailings' }, results.map((sailing) => {
    const from = lowestCabinNaira(sailing) * 100;
    return el('li', { class: 'card cruise' }, [
      productImage(sailing.image, `Illustration of a cruise from ${sailing.departurePort}`),
      el('h3', { text: sailing.name }),
      el('p', { class: 'help', text: `${sailing.line} · ${sailing.ship} · ${countWord(sailing.nights, 'night')}` }),
      el('p', { text: `Departs ${sailing.departurePort}, ${sailing.departureCountry}. Calls at ${sailing.ports.slice(1, 4).join(', ')}${sailing.ports.length > 4 ? ' and more' : ''}.` }),
      el('p', { class: 'price' }, [
        el('span', { text: 'From ' }),
        el('strong', { text: money(from) }),
        el('span', { text: ' per person' }),
      ]),
      link(cruiseHash('cruises/sailing', { id: sailing.id, start: values.start }), `View ${sailing.name}`),
    ]);
  })));
  return page;
}

export function viewCruiseSailing(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Cruise sailing');
  const sailing = findById(CRUISE_SAILINGS, params.id);
  if (!sailing) return missing('We could not find that sailing. Check the link, or search again.');
  const start = params.start ?? '';

  return el('section', { class: 'journey-page cruise-page' }, [
    el('p', {}, [link(cruiseHash('cruises', { port: sailing.departurePort, start, nights: 'any' }), `Back to ${sailing.departurePort} sailings`)]),
    productImage(sailing.image, `Illustration of a cruise from ${sailing.departurePort}`, 'wide'),
    el('h1', { text: sailing.name }),
    el('p', { class: 'help', text: `${sailing.line} · ${sailing.ship} · ${countWord(sailing.nights, 'night')}` }),
    notice(SIMULATED_NOTICE, 'warning'),
    el('h2', { text: 'Ports of call' }),
    el('ol', { class: 'itinerary' }, sailing.ports.map((port, index) => el('li', {}, [
      el('strong', { text: index === 0 ? 'Depart: ' : index === sailing.ports.length - 1 ? 'Return: ' : 'Call: ' }),
      el('span', { text: port }),
    ]))),
    el('h2', { text: 'Cabin categories' }),
    el('p', { class: 'help', text: 'Availability labels are sample values for this build and are not a live count of cabins.' }),
    el('ul', { class: 'cards cabins', 'aria-label': 'Cabin categories' }, sailing.cabins.map((cabin) => {
      const soldOut = cabin.availability === 'Sold out';
      const reviewHref = cruiseHash('cruises/review', { id: sailing.id, cabin: cabin.category, start, travellers: String(DEFAULT_TRAVELLERS) });
      return el('li', { class: 'card cabin' }, [
        el('h3', { text: cabin.category }),
        el('p', { class: 'price' }, [el('strong', { text: money(cabin.perPersonNaira * 100) }), el('span', { text: ' per person, twin share' })]),
        el('p', { class: 'help', text: `Sample availability: ${cabin.availability}` }),
        soldOut
          ? el('p', { class: 'help', text: 'This cabin is sold out in the sample and cannot be reviewed.' })
          : link(reviewHref, `Review ${cabin.category} cabin`, { class: 'primary button' }),
      ]);
    })),
    el('h2', { text: 'Departures' }),
    el('p', { class: 'help', text: `Sample departures: ${sailing.departures.join(', ')}. Availability on your date is not checked in this build.` }),
  ]);
}

export function viewCruiseReview(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Review your cabin');
  const sailing = findById(CRUISE_SAILINGS, params.id);
  if (!sailing) return missing('We could not find that sailing. Check the link, or search again.');
  const cabin = findCabin(sailing, params.cabin);
  if (!cabin || cabin.availability === 'Sold out') {
    return missing('That cabin is not available in the sample. Choose another cabin category.', 'Cabin not available');
  }
  const travellers = parseTravellers(params.travellers) ?? DEFAULT_TRAVELLERS;
  const breakdown = cruisePriceBreakdown(cabin, travellers);

  return el('section', { class: 'journey-page cruise-page' }, [
    el('h1', { text: 'Review your cabin' }),
    notice(SIMULATED_NOTICE, 'warning'),
    notice('Review only. This build does not hold cabins, take payment or issue a booking reference. Nothing here confirms a sailing.', 'warning'),
    el('h2', { text: sailing.name }),
    el('dl', { class: 'facts' }, [
      el('dt', { text: 'Ship' }), el('dd', { text: sailing.ship }),
      el('dt', { text: 'Departs' }), el('dd', { text: `${sailing.departurePort}, ${sailing.departureCountry}` }),
      el('dt', { text: 'Length' }), el('dd', { text: countWord(sailing.nights, 'night') }),
      el('dt', { text: 'Start date' }), el('dd', { text: params.start || 'Not chosen' }),
      el('dt', { text: 'Cabin' }), el('dd', { text: cabin.category }),
      el('dt', { text: 'Travellers' }), el('dd', { text: countWord(travellers, 'traveller') }),
    ]),
    el('h2', { text: 'Price breakdown' }),
    el('table', { class: 'breakdown' }, [
      el('tbody', {}, [
        el('tr', {}, [el('th', { scope: 'row', text: `${cabin.category} cabin per person` }), el('td', { text: money(breakdown.perPerson) })]),
        el('tr', {}, [el('th', { scope: 'row', text: `Travellers (${travellers})` }), el('td', { text: money(breakdown.subtotal) })]),
        el('tr', {}, [el('th', { scope: 'row', text: 'Port taxes and fees' }), el('td', { text: 'Shown at booking' })]),
        el('tr', { class: 'total' }, [el('th', { scope: 'row', text: 'Total (sample)' }), el('td', { text: money(breakdown.total) })]),
      ]),
    ]),
    el('p', { class: 'help', text: 'Prices are simulated for this build. They are not a quote from a cruise line.' }),
    bookingRefusal(),
    el('p', {}, [link(cruiseHash('cruises/sailing', { id: sailing.id, start: params.start ?? '' }), 'Back to sailing details')]),
  ]);
}
