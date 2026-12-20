// Holiday package views: search with validation and sorting, package details with the itinerary and inclusions, and a
// review of the price. Everything here is simulated sample data. Each page says so, and nothing is reserved or paid.

import { el } from './dom.js';
import config from '../config.js';
import { formatMoney } from '../vendor/packages/core/src/money.js';
import { todayInLagos } from './flight-logic.js';
import { CATALOGUE_BOOKING_REFUSAL, HOLIDAY_PACKAGES, SIMULATED_NOTICE } from './simulated-catalogue.js';
import {
  DEFAULT_TRAVELLERS,
  HOLIDAY_SORTS,
  findById,
  holidayPriceBreakdown,
  parseTravellers,
  searchHolidays,
  validateHolidaySearch,
  countWord,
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

function simulatedBanner() {
  return notice(SIMULATED_NOTICE, 'warning');
}

function money(kobo) {
  return formatMoney({ amountMinor: kobo, currency: 'NGN' });
}

function fieldError(id, message) {
  return el('p', { id: `${id}-error`, class: 'field-error', text: message, role: 'alert' });
}

function holidayHash(path, params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined));
  const text = query.toString();
  return text ? `#/${path}?${text}` : `#/${path}`;
}

export function viewHolidaySearch(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Holiday packages');
  const today = todayInLagos();
  const values = {
    destination: params.destination ?? '',
    start: params.start ?? '',
    travellers: params.travellers ?? String(DEFAULT_TRAVELLERS),
    sort: params.sort ?? 'price_asc',
  };
  const hasSearch = Boolean(params.destination || params.start);

  const destination = el('input', { id: 'holiday-destination', name: 'destination', type: 'text', autocomplete: 'off', value: values.destination, required: true, 'aria-describedby': 'holiday-destination-error' });
  const start = el('input', { id: 'holiday-start', name: 'start', type: 'date', min: today, value: values.start, required: true, 'aria-describedby': 'holiday-start-error' });
  const travellers = el('input', { id: 'holiday-travellers', name: 'travellers', type: 'number', inputmode: 'numeric', min: '1', max: '9', value: values.travellers, 'aria-describedby': 'holiday-travellers-error' });
  // Changing the order re-runs a search that is already complete, so the list changes at once.
  const sort = el('select', { id: 'holiday-sort', name: 'sort', onchange: () => { if (destination.value.trim() && start.value) form.requestSubmit(); } }, Object.entries(HOLIDAY_SORTS).map(([value, label]) =>
    el('option', { value, text: label, selected: value === values.sort })));

  const errorSlot = el('div', { role: 'group', 'aria-label': 'Search problems' });

  const form = el('form', {
    class: 'holiday-search',
    novalidate: true,
    onsubmit: (event) => {
      event.preventDefault();
      const input = { destination: destination.value, start: start.value, travellers: travellers.value, sort: sort.value };
      const errors = validateHolidaySearch(input, today);
      errorSlot.replaceChildren();
      if (Object.keys(errors).length > 0) {
        for (const [field, message] of Object.entries(errors)) {
          errorSlot.append(fieldError(`holiday-${field}`, message));
        }
        return;
      }
      location.hash = holidayHash('holidays', {
        destination: destination.value.trim(),
        start: start.value,
        travellers: String(parseTravellers(travellers.value)),
        sort: sort.value,
      });
    },
  }, [
    el('div', { class: 'field' }, [el('label', { for: 'holiday-destination', text: 'Destination' }), destination]),
    el('div', { class: 'field' }, [el('label', { for: 'holiday-start', text: 'Start date' }), start]),
    el('div', { class: 'field' }, [el('label', { for: 'holiday-travellers', text: 'Travellers' }), travellers]),
    el('div', { class: 'field' }, [el('label', { for: 'holiday-sort', text: 'Sort by' }), sort]),
    el('button', { type: 'submit', class: 'primary', text: 'Search holidays' }),
    errorSlot,
  ]);

  const page = el('section', { class: 'journey-page holiday-page' }, [
    el('h1', { text: 'Holiday packages' }),
    el('p', { class: 'help', text: 'Choose a destination, a start date and the number of travellers. Each package includes accommodation, activities and an itinerary.' }),
    simulatedBanner(),
    form,
  ]);

  if (!hasSearch) return page;

  const travellerCount = parseTravellers(values.travellers) ?? DEFAULT_TRAVELLERS;
  const results = searchHolidays(HOLIDAY_PACKAGES, { destination: values.destination, travellers: travellerCount, sort: values.sort });
  page.append(el('h2', { text: `Packages for ${values.destination || 'any destination'}` }));
  page.append(el('p', { class: 'help', text: `${countWord(results.length, 'package')} for ${countWord(travellerCount, 'traveller')}, starting ${values.start || 'on any date'}. Prices are per person in naira, shown for the total number of travellers.` }));

  if (results.length === 0) {
    page.append(notice(`No sample packages match "${values.destination}". Try a region, such as Africa, Asia, Europe or Americas, or a country name.`, 'warning'));
    return page;
  }

  page.append(el('ul', { class: 'cards holiday-results', 'aria-label': 'Holiday packages' }, results.map((pkg) => {
    const total = holidayPriceBreakdown(pkg, travellerCount).total;
    return el('li', { class: 'card holiday' }, [
      productImage(pkg.image, `Illustration of ${pkg.destination}`),
      el('h3', { text: pkg.name }),
      el('p', { class: 'help', text: `${pkg.destination}, ${pkg.country} · ${countWord(pkg.nights, 'night')} · rated ${pkg.rating.toFixed(1)}` }),
      el('p', { text: pkg.summary }),
      el('p', { class: 'price' }, [
        el('strong', { text: money(total) }),
        el('span', { text: ` total for ${countWord(travellerCount, 'traveller')}` }),
      ]),
      link(holidayHash('holidays/package', { id: pkg.id, start: values.start, travellers: String(travellerCount) }), `View ${pkg.name}`),
    ]);
  })));
  return page;
}

export function viewHolidayPackage(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Holiday package');
  const pkg = findById(HOLIDAY_PACKAGES, params.id);
  if (!pkg) {
    return el('section', { class: 'journey-page holiday-page' }, [
      el('h1', { text: 'Package not found' }),
      notice('We could not find that holiday package. Check the link, or search again.', 'warning'),
      el('p', {}, [link('#/holidays', 'Search holiday packages')]),
    ]);
  }
  const travellers = parseTravellers(params.travellers) ?? DEFAULT_TRAVELLERS;
  const start = params.start ?? '';
  const breakdown = holidayPriceBreakdown(pkg, travellers);
  const reviewHref = holidayHash('holidays/review', { id: pkg.id, start, travellers: String(travellers) });

  return el('section', { class: 'journey-page holiday-page' }, [
    el('p', {}, [link(holidayHash('holidays', { destination: pkg.destination, start, travellers: String(travellers) }), `Back to ${pkg.destination} packages`)]),
    productImage(pkg.image, `Illustration of ${pkg.destination}`, 'wide'),
    el('h1', { text: pkg.name }),
    el('p', { class: 'help', text: `${pkg.destination}, ${pkg.country} · ${countWord(pkg.nights, 'night')} · rated ${pkg.rating.toFixed(1)}` }),
    simulatedBanner(),
    el('p', { text: pkg.summary }),
    el('h2', { text: 'Accommodation' }),
    el('p', { text: pkg.accommodation }),
    el('h2', { text: 'Activities' }),
    el('ul', {}, pkg.activities.map((item) => el('li', { text: item }))),
    el('h2', { text: 'Itinerary' }),
    el('ol', { class: 'itinerary' }, pkg.itinerary.map((day) => el('li', {}, [
      el('strong', { text: `Day ${day.day}: ${day.title}. ` }),
      el('span', { text: day.text }),
    ]))),
    el('h2', { text: 'Included' }),
    el('ul', {}, pkg.inclusions.map((item) => el('li', { text: item }))),
    el('h2', { text: 'Not included' }),
    el('ul', {}, pkg.exclusions.map((item) => el('li', { text: item }))),
    el('h2', { text: 'Price' }),
    el('p', { class: 'price' }, [
      el('strong', { text: money(breakdown.total) }),
      el('span', { text: ` for ${countWord(travellers, 'traveller')} (${money(breakdown.perPerson)} each)` }),
    ]),
    el('p', { class: 'help', text: `Sample departures: ${pkg.departures.join(', ')}. Availability on your date is not checked in this build.` }),
    el('p', {}, [link(reviewHref, 'Review this package', { class: 'primary button' })]),
  ]);
}

export function viewHolidayReview(params = {}) {
  if (!config.SAMPLE_INVENTORY) return catalogueUnavailable('Review your holiday');
  const pkg = findById(HOLIDAY_PACKAGES, params.id);
  if (!pkg) {
    return el('section', { class: 'journey-page holiday-page' }, [
      el('h1', { text: 'Package not found' }),
      notice('We could not find that holiday package. Check the link, or search again.', 'warning'),
      el('p', {}, [link('#/holidays', 'Search holiday packages')]),
    ]);
  }
  const travellers = parseTravellers(params.travellers) ?? DEFAULT_TRAVELLERS;
  const breakdown = holidayPriceBreakdown(pkg, travellers);

  return el('section', { class: 'journey-page holiday-page' }, [
    el('h1', { text: 'Review your holiday' }),
    simulatedBanner(),
    notice('Review only. This build does not reserve places, take payment or issue a booking reference. Nothing here confirms a holiday.', 'warning'),
    el('h2', { text: pkg.name }),
    el('dl', { class: 'facts' }, [
      el('dt', { text: 'Destination' }), el('dd', { text: `${pkg.destination}, ${pkg.country}` }),
      el('dt', { text: 'Length' }), el('dd', { text: countWord(pkg.nights, 'night') }),
      el('dt', { text: 'Start date' }), el('dd', { text: params.start || 'Not chosen' }),
      el('dt', { text: 'Travellers' }), el('dd', { text: countWord(travellers, 'traveller') }),
    ]),
    el('h2', { text: 'Price breakdown' }),
    el('table', { class: 'breakdown' }, [
      el('tbody', {}, [
        el('tr', {}, [el('th', { scope: 'row', text: `Package per person (${countWord(travellers, 'traveller')})` }), el('td', { text: money(breakdown.perPerson * travellers) })]),
        el('tr', {}, [el('th', { scope: 'row', text: 'Taxes and fees' }), el('td', { text: 'Shown at booking' })]),
        el('tr', { class: 'total' }, [el('th', { scope: 'row', text: 'Total (sample)' }), el('td', { text: money(breakdown.total) })]),
      ]),
    ]),
    el('p', { class: 'help', text: 'Prices are simulated for this build. They are not a quote from a supplier.' }),
    bookingRefusal(),
    el('p', {}, [link(holidayHash('holidays/package', { id: pkg.id, start: params.start ?? '', travellers: String(travellers) }), 'Back to package details')]),
  ]);
}
