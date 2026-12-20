// Hotel views: search with filters and sorting, property details with room selection, the lead guest, the quote review with
// its price breakdown and cancellation policy, booking, and the trip view with supported cancellation. Plain DOM, text via
// textContent. Every room, price and status comes from the API. Every hotel result says it is a development fixture.
//
// Truthful status: a room is held for 15 minutes. This build takes no payment, does not confirm rooms with a property and
// sends nothing to a hotel. Each view says so.

import config from '../config.js';
import { el } from './dom.js';
import { api } from './api.js';
import { ApiError } from './api-client.js';
import { formatMoney } from '../vendor/packages/core/src/money.js';
import {
  accessToken,
  clearHotelSelection,
  getHotelSelection,
  requestRender,
  setDevSession,
  setFlash,
  startHotelSelection,
  updateHotelSelection,
} from './journey-state.js';
import {
  HOTEL_SORT_LABELS,
  MAX_GUESTS,
  MAX_ROOMS,
  amenitiesIn,
  applyFilters,
  checkSearch,
  checkStay,
  filtersFromParams,
  guestsWord,
  hotelHash,
  nightsWord,
  paramsFromFilters,
  paramsFromStay,
  priceLimitCurrency,
  roomsWord,
  stayFromParams,
  todayInLagos,
} from './hotel-logic.js';

export const FIXTURE_NOTICE = 'Sample inventory for development. Hotels, rooms and rates here are simulated, not live. Nothing is booked.';
const NOT_CONNECTED = 'Hotel rooms are not connected in this build. GO does not show rates it cannot book.';
const MAX_CHILDREN_IN_FORM = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_LIMIT = 20;
const cache = new Map(); // search results, kept in memory for the page session only
let destinationsCache = null; // the destinations the API listed, kept for the page session only

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

function notice(text, kind = 'info') {
  return el('p', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status', text });
}

function link(href, text) {
  return el('a', { href, text });
}

function newKey(prefix) {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

function money(amountMinor, currency) {
  return formatMoney({ amountMinor, currency });
}

function stars(count) {
  return `${count}-star`;
}

// A calendar date (YYYY-MM-DD) read as a date, never shifted by a time zone.
function dateLabel(isoDate) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

// A held room's expiry, in Lagos time (where GO's customers are).
function lagosTime(utc) {
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(utc))} (Lagos time)`;
}

// Nights between two calendar dates (both already validated by the form and the API).
function nightsOf(checkIn, checkOut) {
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86400000);
}

function fixtureNotice() {
  return notice(FIXTURE_NOTICE, 'warning');
}

function cacheKey(search) {
  return `hotels:${new URLSearchParams(search).toString()}`;
}

function remember(key, outcome) {
  cache.set(key, outcome);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
}

// ---- The stay form: destination (search only), dates, rooms, adults and children with their ages ----------------------

function stayForm(initial, { showDestination, targetPath, extra = {}, submitLabel, destinations = [] }) {
  const today = todayInLagos();
  const summary = el('div', { class: 'error-summary', id: 'stay-errors', tabindex: '-1', role: 'alert', hidden: true }, [
    el('h2', { text: 'Please check these details' }),
    el('ul', { id: 'stay-error-list' }),
  ]);
  const destination = el('select', { id: 'stay-destination', name: 'destinationId' }, [
    el('option', { value: '', text: 'Choose a destination' }),
    ...destinations.map((item) => el('option', { value: item.id, text: item.label, selected: item.id === initial.destinationId })),
  ]);
  const checkIn = el('input', { id: 'stay-checkin', type: 'date', min: today, value: initial.checkIn, required: 'required', 'aria-required': 'true' });
  const checkOut = el('input', { id: 'stay-checkout', type: 'date', min: today, value: initial.checkOut, required: 'required', 'aria-required': 'true' });
  const rooms = el('select', { id: 'stay-rooms', name: 'rooms' }, range(1, MAX_ROOMS).map((n) => el('option', {
    value: String(n), text: roomsWord(n), selected: n === initial.rooms,
  })));
  const adults = el('select', { id: 'stay-adults', name: 'adults' }, range(1, MAX_GUESTS).map((n) => el('option', {
    value: String(n), text: n === 1 ? '1 adult' : `${n} adults`, selected: n === initial.adults,
  })));
  const childCount = el('select', { id: 'stay-children', name: 'children' }, range(0, MAX_CHILDREN_IN_FORM).map((n) => el('option', {
    value: String(n), text: n === 0 ? 'No children' : n === 1 ? '1 child' : `${n} children`, selected: n === initial.childAges.length,
  })));
  const ageBox = el('div', { class: 'child-ages' });
  const ageSelects = [];

  function paintAges() {
    const count = Number(childCount.value);
    const previous = ageSelects.map((select) => select.value);
    ageSelects.length = 0;
    for (let index = 0; index < count; index += 1) {
      const current = previous[index] ?? (initial.childAges[index] !== undefined ? String(initial.childAges[index]) : '');
      ageSelects.push(el('select', { id: `stay-age-${index + 1}`, 'aria-label': `Child ${index + 1} age` }, [
        el('option', { value: '', text: 'Choose age' }),
        ...range(0, 17).map((age) => el('option', { value: String(age), text: age === 1 ? '1 year' : `${age} years`, selected: String(age) === current })),
      ]));
    }
    ageBox.replaceChildren(...ageSelects.map((select, index) => el('div', { class: 'field' }, [
      el('label', { for: `stay-age-${index + 1}`, text: `Child ${index + 1} age` }),
      select,
    ])));
  }
  childCount.addEventListener('change', paintAges);
  paintAges();

  const form = el('form', {
    class: 'stay-form',
    novalidate: 'novalidate',
    'aria-label': showDestination ? 'Search hotels' : 'Dates and guests',
    onsubmit: (event) => {
      event.preventDefault();
      const raw = {
        destinationId: showDestination ? destination.value : initial.destinationId,
        checkIn: checkIn.value,
        checkOut: checkOut.value,
        rooms: Number(rooms.value),
        adults: Number(adults.value),
        childAges: ageSelects.map((select) => (select.value === '' ? Number.NaN : Number(select.value))),
      };
      const checked = showDestination ? checkSearch(raw, today) : checkStay(raw, today);
      if (!checked.ok) {
        const messages = Object.values(checked.errors);
        if (raw.childAges.some((age) => Number.isNaN(age))) messages.push('Choose the age of each child.');
        summary.hidden = false;
        summary.querySelector('#stay-error-list').replaceChildren(...messages.map((text) => el('li', { text })));
        summary.focus();
        return;
      }
      const params = { ...extra, ...paramsFromStay({ ...checked.input ?? checked.stay, destinationId: raw.destinationId }) };
      if (!showDestination) delete params.destinationId;
      location.hash = hotelHash(targetPath, params);
    },
  }, [
    summary,
    showDestination ? el('div', { class: 'field' }, [el('label', { for: 'stay-destination', text: 'Destination' }), destination]) : null,
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', { for: 'stay-checkin', text: 'Check-in' }), checkIn]),
      el('div', { class: 'field' }, [el('label', { for: 'stay-checkout', text: 'Check-out' }), checkOut]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', { for: 'stay-rooms', text: 'Rooms' }), rooms]),
      el('div', { class: 'field' }, [el('label', { for: 'stay-adults', text: 'Adults' }), adults]),
      el('div', { class: 'field' }, [el('label', { for: 'stay-children', text: 'Children' }), childCount]),
    ]),
    ageBox,
    el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'primary', text: submitLabel })]),
  ].filter(Boolean));
  return form;
}

// ---- Search and results ------------------------------------------------------------------------------------------

function starsNode(count) {
  return el('span', { class: 'stars', 'aria-label': stars(count), text: `${count} star${count === 1 ? '' : 's'}` });
}

function resultCard(property, searchParams) {
  const bookable = property.rooms.filter((room) => room.available).length;
  return el('li', { class: 'card hotel-card' }, [
    el('p', { class: 'flag', text: 'Sample inventory' }),
    el('h2', {}, [link(hotelHash('hotels/property', { ...searchParams, id: property.propertyId }), property.name)]),
    el('p', { class: 'help' }, [starsNode(property.starRating), ` · ${property.city}, ${property.countryCode}`]),
    el('p', { class: 'price-from', text: property.fromTotalMinor === null
      ? 'No room is free for these dates'
      : `From ${money(property.fromTotalMinor, property.currency)} for the whole stay` }),
    el('p', { class: 'help', text: `${bookable} of ${property.rooms.length} room types free for these dates` }),
    el('p', { class: 'help', text: property.amenities.slice(0, 4).join(' · ') }),
    el('p', {}, [link(hotelHash('hotels/property', { ...searchParams, id: property.propertyId }), `View rooms at ${property.name}`)]),
  ]);
}

// Filters and sort are kept in the URL. Changing one changes the hash, and the page reads the answer it already has.
function filterBar(params, filters, amenities, searchParams, currency) {
  const change = (next) => {
    location.hash = hotelHash('hotels', { ...searchParams, ...paramsFromFilters(next) });
  };
  return el('form', { class: 'hotel-filters', 'aria-label': 'Filter and sort hotels', onsubmit: (event) => event.preventDefault() }, [
    el('div', { class: 'field' }, [
      el('label', { for: 'filter-sort', text: 'Sort by' }),
      el('select', { id: 'filter-sort', onchange: (event) => change({ ...filters, sort: event.target.value }) },
        Object.entries(HOTEL_SORT_LABELS).map(([value, text]) => el('option', { value, text, selected: value === filters.sort }))),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: 'filter-max', text: currency ? `Highest total in ${currency} (whole units)` : 'Highest total' }),
      el('input', {
        id: 'filter-max', type: 'number', min: '1', inputmode: 'numeric', placeholder: 'No limit',
        value: filters.maxMajor ?? '',
        disabled: currency === null,
        onchange: (event) => {
          const value = Number(event.target.value);
          change({ ...filters, maxMajor: Number.isFinite(value) && value > 0 ? value : null });
        },
      }),
      currency === null
        ? el('p', { class: 'help', text: 'A price limit needs hotels priced in one currency. These hotels are priced in more than one.' })
        : null,
    ]),
    el('fieldset', { class: 'amenity-filter' }, [
      el('legend', { text: 'Amenities (all must be offered)' }),
      ...amenities.map((amenity, index) => el('label', { class: 'check' }, [
        el('input', {
          type: 'checkbox',
          id: `filter-amenity-${index}`,
          checked: filters.amenities.includes(amenity),
          onchange: (event) => {
            const next = event.target.checked
              ? [...filters.amenities, amenity]
              : filters.amenities.filter((item) => item !== amenity);
            change({ ...filters, amenities: next });
          },
        }),
        ` ${amenity}`,
      ])),
    ]),
    el('label', { class: 'check' }, [
      el('input', {
        type: 'checkbox',
        id: 'filter-available',
        checked: filters.availableOnly,
        onchange: (event) => change({ ...filters, availableOnly: event.target.checked }),
      }),
      ' Only hotels with a room free for these dates',
    ]),
  ]);
}

function searchErrorNode(error, retry) {
  if (error instanceof ApiError && error.status === 422) {
    return notice('Check the search details above.', 'error');
  }
  const unavailable = error instanceof ApiError && (error.status === 503 || error.status === 0);
  const nodes = [notice(error instanceof ApiError ? error.message : 'Something went wrong. Please try again.', unavailable ? 'warning' : 'error')];
  if (unavailable) nodes.push(el('p', {}, [el('button', { type: 'button', class: 'secondary', text: 'Try again', onclick: retry })]));
  return el('div', { class: 'card' }, nodes);
}

function resultsNode(outcome, params, searchParams, destinations) {
  const filters = filtersFromParams(params);
  const amenities = amenitiesIn(outcome.results ?? []);
  const visible = applyFilters(outcome.results ?? [], filters);
  const currency = priceLimitCurrency(outcome.results ?? []);
  const destination = destinations.find((item) => item.id === searchParams.destinationId)?.label ?? 'this destination';
  const nodes = [fixtureNotice()];
  if (outcome.results.length === 0) {
    nodes.push(notice(outcome.notFitting > 0
      ? `No room in ${destination} fits ${guestsWord(Number(searchParams.adults), searchParams.childAges ? searchParams.childAges.split(',').filter(Boolean).length : 0)} in ${roomsWord(Number(searchParams.rooms))}. Change the rooms or guests above.`
      : `No hotels in ${destination} are listed for these dates. Try other dates.`, 'info'));
    return nodes;
  }
  nodes.push(filterBar(params, filters, amenities, searchParams, currency));
  if (filters.maxMajor !== null && currency === null) {
    nodes.push(notice('The price limit is not applied: these hotels are priced in more than one currency, and GO does not convert between them.', 'info'));
  }
  nodes.push(el('p', { class: 'help', role: 'status', text: `${visible.length} ${visible.length === 1 ? 'hotel' : 'hotels'} for ${nightsWord(nightsOf(searchParams.checkIn, searchParams.checkOut))}, ${destination}` }));
  if (visible.length === 0) nodes.push(notice('No hotels match these filters. Clear a filter to see more.', 'info'));
  nodes.push(el('ul', { class: 'hotel-list', 'aria-label': 'Hotels' }, visible.map((property) => resultCard(property, searchParams))));
  return nodes;
}

// The search page: the destinations come from the API. When hotel rooms are not connected, the page says so and offers no form.
export function viewHotelSearch(params = {}) {
  const page = el('section', { class: 'journey-page hotel-page' }, [el('h1', { text: 'Find a hotel' })]);
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  const slot = el('div', { class: 'hotel-search-body', 'aria-live': 'polite' }, [notice('Loading hotel destinations…', 'info')]);
  page.append(slot);
  if (destinationsCache) {
    slot.replaceChildren(...searchBody(params, destinationsCache));
    return page;
  }
  const load = () => {
    slot.replaceChildren(notice('Loading hotel destinations…', 'info'));
    api.hotelDestinations()
      .then((data) => {
        if (!slot.isConnected) return;
        destinationsCache = data.destinations ?? [];
        slot.replaceChildren(...searchBody(params, destinationsCache));
      })
      .catch((error) => {
        if (!slot.isConnected) return;
        if (error instanceof ApiError && error.status === 503) {
          slot.replaceChildren(notice(NOT_CONNECTED, 'warning'));
          return;
        }
        slot.replaceChildren(searchErrorNode(error, load));
      });
  };
  load();
  return page;
}

// The form, and the results for the search in the URL, once the destinations are known.
function searchBody(params, destinations) {
  const nodes = [fixtureNotice()];
  const initial = stayFromParams(params);
  nodes.push(stayForm(initial, { showDestination: true, targetPath: 'hotels', submitLabel: 'Search hotels', destinations }));

  if (params.destinationId === undefined) {
    nodes.push(notice('Choose a destination and your dates to see rooms.', 'info'));
    return nodes;
  }
  const checked = checkSearch(initial);
  if (!checked.ok) {
    nodes.push(notice('Check the search details above.', 'error'));
    return nodes;
  }

  const searchParams = paramsFromStay(checked.input);
  const body = el('div', { class: 'results-body', 'aria-live': 'polite' }, [notice('Searching rooms…', 'info')]);
  nodes.push(body);
  const key = cacheKey(searchParams);

  const show = (outcome) => body.replaceChildren(...resultsNode(outcome, params, searchParams, destinations));
  const load = () => {
    body.replaceChildren(notice('Searching rooms…', 'info'));
    api.searchHotels(searchParams)
      .then((data) => {
        if (!body.isConnected) return;
        const outcome = { ...data, results: data.results ?? [] };
        remember(key, outcome);
        show(outcome);
      })
      .catch((error) => {
        if (!body.isConnected) return;
        body.replaceChildren(searchErrorNode(error, load));
      });
  };

  if (cache.has(key)) show(cache.get(key));
  else load();
  return nodes;
}

// ---- Property and room selection -----------------------------------------------------------------------------------

function roomCard(room, property, stay) {
  const status = room.available
    ? `${room.remainingRooms} ${room.remainingRooms === 1 ? 'room' : 'rooms'} left for these dates`
    : 'Sold out for these dates';
  const choose = room.available
    ? el('button', {
      type: 'button',
      class: 'primary',
      text: `Choose ${room.roomName.toLowerCase()}`,
      onclick: () => {
        startHotelSelection({
          stay,
          propertyId: property.propertyId,
          propertyName: property.name,
          city: property.city,
          roomTypeId: room.roomTypeId,
          roomName: room.roomName,
          cancellation: property.cancellation,
          fixtureSummary: { nights: room.nights, totalMinor: room.totalMinor, currency: room.currency },
        });
        location.hash = '#/hotels/guest';
      },
    })
    : el('p', { class: 'help', text: 'Choose different dates or fewer rooms to see whether this room is free.' });
  return el('article', { class: 'card room-option', 'aria-labelledby': `room-${room.roomTypeId}-title` }, [
    el('h2', { id: `room-${room.roomTypeId}-title`, text: room.roomName }),
    el('p', { class: 'help', text: room.description }),
    el('p', { class: room.available ? 'help' : 'notice warning', text: status }),
    el('dl', { class: 'breakdown' }, room.lines.flatMap((line) => [
      el('dt', { text: line.label }),
      el('dd', { text: money(line.amountMinor, room.currency) }),
    ])),
    el('p', { class: 'total', text: `Total for the stay: ${money(room.totalMinor, room.currency)}` }),
    choose,
  ]);
}

export function viewHotelProperty(params = {}) {
  const page = el('section', { class: 'journey-page hotel-page' });
  const id = params.id ?? '';
  if (!/^[a-z0-9_]{1,80}$/.test(id)) {
    page.append(el('h1', { text: 'Hotel not found' }), notice('We could not find that hotel. Check the link, or search again.', 'warning'), el('p', {}, [link('#/hotels', 'Find a hotel')]));
    return page;
  }
  page.append(fixtureNotice());
  const initial = stayFromParams(params);
  const checked = checkStay(initial);
  page.append(stayForm(initial, { showDestination: false, targetPath: 'hotels/property', extra: { id }, submitLabel: 'Update dates and guests' }));
  if (!checked.ok) {
    page.append(notice('Check the dates and guests above to see the rooms.', 'info'));
    return page;
  }
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  const body = el('div', { class: 'property-body', 'aria-live': 'polite' }, [notice('Loading this hotel…', 'info')]);
  page.append(body);
  const stayQuery = paramsFromStay(checked.stay);
  const back = link(hotelHash('hotels', { destinationId: initial.destinationId || undefined, ...stayQuery }), 'Back to hotels');
  page.append(el('p', {}, [back]));

  const show = (data) => {
    const property = data.property;
    const searchStay = data.search;
    body.replaceChildren(
      el('h1', { text: property.name }),
      el('p', { class: 'help' }, [starsNode(property.starRating), ` · ${property.city}, ${property.countryCode}`]),
      el('p', { text: property.description }),
      el('dl', { class: 'facts' }, [
        el('dt', { text: 'Check-in' }), el('dd', { text: `From ${property.checkInTime}` }),
        el('dt', { text: 'Check-out' }), el('dd', { text: `By ${property.checkOutTime}` }),
        el('dt', { text: 'Cancellation' }), el('dd', { text: property.cancellation }),
      ]),
      el('h2', { text: 'Amenities' }),
      el('ul', { class: 'amenity-list' }, property.amenities.map((item) => el('li', { text: item }))),
      el('h2', { text: `Rooms for ${nightsWord(nightsOf(searchStay.checkIn, searchStay.checkOut))}, ${roomsWord(searchStay.rooms)}, ${guestsWord(searchStay.adults, searchStay.childAges.length)}` }),
      property.rooms.length === 0
        ? notice('No room at this hotel fits this group. Change the guests above.', 'info')
        : el('div', { class: 'room-list' }, property.rooms.map((room) => roomCard(room, property, searchStay))),
    );
  };
  const load = () => {
    body.replaceChildren(notice('Loading this hotel…', 'info'));
    api.getHotelProperty({ id, ...stayQuery })
      .then((data) => {
        if (!body.isConnected) return;
        show(data);
      })
      .catch((error) => {
        if (!body.isConnected) return;
        if (error instanceof ApiError && error.status === 404) {
          body.replaceChildren(el('h1', { text: 'Hotel not found' }), notice('We could not find that hotel. Check the link, or search again.', 'warning'));
          return;
        }
        body.replaceChildren(searchErrorNode(error, load));
      });
  };
  load();
  return page;
}

// ---- Lead guest ------------------------------------------------------------------------------------------------------

const NAME = /^[\p{L}\p{M}][\p{L}\p{M} '.-]{0,49}$/u;

export function viewHotelGuest() {
  const sel = getHotelSelection();
  const page = el('section', { class: 'journey-page hotel-page' }, [el('h1', { text: 'Lead guest' })]);
  if (!sel) {
    page.append(notice('Your room selection is not here any more. Search again to choose a room.', 'warning'), el('p', {}, [link('#/hotels', 'Find a hotel')]));
    return page;
  }
  page.append(selectionSummary(sel));
  const first = el('input', { id: 'guest-first', type: 'text', autocomplete: 'given-name', maxlength: '50', required: 'required', 'aria-required': 'true' });
  const last = el('input', { id: 'guest-last', type: 'text', autocomplete: 'family-name', maxlength: '50', required: 'required', 'aria-required': 'true' });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  page.append(el('form', {
    class: 'guest-form',
    novalidate: 'novalidate',
    'aria-label': 'Lead guest',
    onsubmit: (event) => {
      event.preventDefault();
      const firstName = first.value.trim();
      const lastName = last.value.trim();
      let message = '';
      if (firstName.length < 2 || !NAME.test(firstName)) message = 'Enter the first name, as it appears on the identity document.';
      else if (lastName.length < 2 || !NAME.test(lastName)) message = 'Enter the last name, as it appears on the identity document.';
      if (message) {
        error.textContent = message;
        error.hidden = false;
        return;
      }
      updateHotelSelection({ guest: { firstName, lastName }, quote: null, quoteKey: null, bookingKey: null });
      location.hash = '#/hotels/review';
    },
  }, [
    el('p', { class: 'help', text: 'Enter the lead guest name exactly as it appears on the identity document they will use at check-in. Other guests are asked for at the hotel.' }),
    el('div', { class: 'field' }, [el('label', { for: 'guest-first', text: 'First name' }), first]),
    el('div', { class: 'field' }, [el('label', { for: 'guest-last', text: 'Last name' }), last]),
    error,
    el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'primary', text: 'Review this room' })]),
  ]));
  return page;
}

function selectionSummary(sel) {
  const stay = sel.stay;
  return el('div', { class: 'card selection-summary' }, [
    el('p', { class: 'flag', text: 'Sample inventory' }),
    el('h2', { text: `${sel.propertyName}, ${sel.roomName}` }),
    el('p', { class: 'help', text: `${dateLabel(stay.checkIn)} to ${dateLabel(stay.checkOut)} · ${nightsWord(sel.fixtureSummary.nights)} · ${roomsWord(stay.rooms)} · ${guestsWord(stay.adults, stay.childAges.length)}` }),
  ]);
}

// ---- Quote review and booking -------------------------------------------------------------------------------------

function signInPrompt() {
  const children = [
    notice('Sign in to hold this room for 15 minutes. Your selection is kept while this page stays open.', 'info'),
    el('p', {}, [link('#/sign-in', 'Sign in'), ' or ', link('#/sign-up', 'create an account'), '.']),
  ];
  if (config.DEVELOPMENT_JOURNEY) {
    children.push(el('button', {
      type: 'button',
      class: 'secondary',
      text: 'Use development sign-in',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const session = await api.devSession();
          setDevSession({ accessToken: session.accessToken, expiresAtUtc: session.expiresAtUtc });
          requestRender();
        } catch (error) {
          button.disabled = false;
          button.after(notice(error instanceof ApiError ? error.message : 'Development sign-in is not available.', 'error'));
        }
      },
    }));
  }
  return el('div', { class: 'card sign-in-prompt' }, children);
}

function stayPayload(sel) {
  const stay = sel.stay;
  return {
    propertyId: sel.propertyId,
    roomTypeId: sel.roomTypeId,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: stay.rooms,
    adults: stay.adults,
    childAges: stay.childAges,
  };
}

function refusalNode(error, retry, searchHref) {
  if (error.status === 401) return signInPrompt();
  const nodes = [notice(error.message, error.status === 0 || error.status === 503 ? 'warning' : 'error')];
  if (error.errors) nodes.push(el('ul', {}, Object.values(error.errors).map((message) => el('li', { text: String(message) }))));
  const ended = error.status === 409 && ['sold_out', 'hold_expired', 'quote_used', 'offer_not_bookable'].includes(error.code);
  if (ended) nodes.push(el('p', {}, [link(searchHref, 'Search for current rooms')]));
  else if (error.status === 0 || error.status === 503) nodes.push(el('p', {}, [el('button', { type: 'button', class: 'secondary', text: 'Try again', onclick: retry })]));
  return el('div', { class: 'card' }, nodes);
}

function toApiError(error) {
  return error instanceof ApiError ? error : new ApiError(0, 'network', 'We could not reach GO. Check your connection and try again.');
}

function searchHrefOf(sel) {
  return hotelHash('hotels', { destinationId: sel.destinationId, ...paramsFromStay(sel.stay) });
}

function quoteNode(quote, sel, onBook) {
  const held = quote.status === 'held';
  // A sample quote is a price only. It holds nothing and the booking step refuses, so it never claims a hold.
  const sample = quote.isSample === true;
  const lines = quote.breakdown?.lines ?? [];
  return el('div', { class: 'quote' }, [
    fixtureNotice(),
    el('h2', { text: sample ? 'Sample price for this room' : held ? 'Room held for 15 minutes' : 'This room hold has ended' }),
    sample
      ? notice('Sample quote only. This room is not held and nothing is booked.', 'warning')
      : held
        ? notice(`Held until ${lagosTime(quote.expiresAtUtc)}. If the hold ends, search again for current rooms.`)
        : notice('The room hold has ended. Search again for current rooms.', 'warning'),
    el('h2', { text: 'Your stay' }),
    el('dl', { class: 'facts' }, [
      el('dt', { text: 'Hotel' }), el('dd', { text: `${quote.property.name}, ${sel.city}` }),
      el('dt', { text: 'Room' }), el('dd', { text: quote.room.name }),
      el('dt', { text: 'Dates' }), el('dd', { text: `${dateLabel(quote.stay.checkIn)} to ${dateLabel(quote.stay.checkOut)} (${nightsWord(quote.stay.nights)})` }),
      el('dt', { text: 'Rooms and guests' }), el('dd', { text: `${roomsWord(quote.stay.rooms)}, ${guestsWord(quote.stay.adults, quote.stay.childAges.length)}` }),
      el('dt', { text: 'Lead guest' }), el('dd', { text: `${sel.guest.firstName} ${sel.guest.lastName}` }),
    ]),
    el('h2', { text: 'Price breakdown' }),
    el('dl', { class: 'breakdown' }, lines.flatMap((line) => [
      el('dt', { text: line.label }),
      el('dd', { text: money(line.amountMinor, quote.currency) }),
    ])),
    el('p', { class: 'total', text: `Total: ${money(quote.amountMinor, quote.currency)}` }),
    el('h2', { text: 'Cancellation' }),
    el('p', { text: quote.cancellation }),
    el('h2', { text: 'What happens next' }),
    el('ul', {}, [
      el('li', { text: sample ? 'Nothing is held and nothing is paid. Booking is not available in this build.' : 'Booking keeps this room for you. Nothing is paid.' }),
      el('li', { text: 'The hotel has not confirmed the room. GO does not take payment and does not contact hotels in this build.' }),
    ]),
    sample
      ? el('button', { type: 'button', class: 'primary', text: 'Confirm booking', onclick: onBook })
      : held
      ? el('button', { type: 'button', class: 'primary', text: 'Book this room', onclick: onBook })
      : el('p', {}, [link(searchHrefOf(sel), 'Search for current rooms')]),
  ]);
}

export function viewHotelReview() {
  const sel = getHotelSelection();
  const page = el('section', { class: 'journey-page hotel-page' }, [el('h1', { text: 'Review your room' })]);
  if (!sel) {
    page.append(notice('Your room selection is not here any more. Search again to choose a room.', 'warning'), el('p', {}, [link('#/hotels', 'Find a hotel')]));
    return page;
  }
  if (!sel.guest) {
    page.append(notice('Add the lead guest name first.', 'info'), el('p', {}, [link('#/hotels/guest', 'Lead guest')]));
    return page;
  }
  page.append(selectionSummary(sel));
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  // The sign-in prompt guards a real hold. Sample mode holds nothing, so it does not ask for sign-in.
  if (config.API_BASE_URL && !accessToken()) {
    page.append(signInPrompt());
    return page;
  }
  const body = el('div', { class: 'review-body' });
  page.append(body);
  if (sel.quote) {
    body.replaceChildren(quoteNode(sel.quote, sel, () => createBooking(body)));
    return page;
  }
  holdRoom(body);
  return page;
}

// Creates the hold once per selection. A retry reuses the key, so a repeated tap returns the same hold.
function holdRoom(body) {
  const sel = getHotelSelection();
  body.replaceChildren(notice('Holding this room…', 'info'));
  const key = sel.quoteKey ?? newKey('hquote');
  updateHotelSelection({ quoteKey: key });
  api.createHotelQuote({ stay: stayPayload(sel), idempotencyKey: key })
    .then(({ quote }) => {
      if (!body.isConnected) return;
      updateHotelSelection({ quote });
      body.replaceChildren(quoteNode(quote, getHotelSelection(), () => createBooking(body)));
    })
    .catch((error) => {
      if (!body.isConnected) return;
      const apiError = toApiError(error);
      if (apiError instanceof ApiError && apiError.status === 409) updateHotelSelection({ quoteKey: null });
      body.replaceChildren(refusalNode(apiError, () => holdRoom(body), searchHrefOf(sel)));
    });
}

function createBooking(body) {
  const sel = getHotelSelection();
  if (!sel?.quote) return;
  const key = sel.bookingKey ?? newKey('hbook');
  updateHotelSelection({ bookingKey: key });
  body.replaceChildren(notice('Booking this room…', 'info'));
  api.createHotelBooking({ quoteId: sel.quote.id, guest: sel.guest, idempotencyKey: key })
    .then(({ booking }) => {
      clearHotelSelection();
      setFlash('Your room is held. Nothing is paid and the hotel has not confirmed it yet.');
      location.hash = `#/trip?id=${encodeURIComponent(booking.id)}`;
    })
    .catch((error) => {
      if (!body.isConnected) return;
      const apiError = toApiError(error);
      if (['hold_expired', 'quote_used', 'idempotency_conflict'].includes(apiError.code)) {
        updateHotelSelection({ quote: null, quoteKey: null, bookingKey: null });
      }
      if (apiError.status !== 0 && apiError.status !== 503) updateHotelSelection({ bookingKey: null });
      body.replaceChildren(refusalNode(apiError, () => createBooking(body), searchHrefOf(sel)));
    });
}

// ---- Trips -------------------------------------------------------------------------------------------------------

const HOTEL_HEADINGS = {
  quoted: 'Room held',
  expired: 'Room hold ended',
  cancelled: 'Room hold cancelled',
};

export function hotelTripCard(trip) {
  return el('li', { class: 'card trip-card hotel-trip-card' }, [
    el('p', { class: 'flag', text: 'Hotel · development fixture' }),
    el('h2', {}, [link(`#/trip?id=${encodeURIComponent(trip.id)}`, trip.property.name)]),
    el('p', { text: HOTEL_HEADINGS[trip.status] ?? 'Status not available in this build' }),
    el('p', { class: 'help', text: `${dateLabel(trip.stay.checkIn)} to ${dateLabel(trip.stay.checkOut)} · ${guestsWord(trip.stay.adults, trip.stay.childAges.length)}` }),
  ]);
}

function cancelControl(trip, onCancelled) {
  const confirm = el('button', { type: 'button', class: 'secondary', text: 'Cancel this room hold' });
  const holder = el('div', { class: 'cancel-control' }, [
    el('p', { class: 'help', text: 'Cancelling releases this room. Nothing has been paid, so nothing is refunded.' }),
    confirm,
  ]);
  confirm.addEventListener('click', () => {
    holder.replaceChildren(
      notice('Are you sure? You will need to search again to book this room.', 'warning'),
      el('button', {
        type: 'button',
        class: 'primary',
        text: 'Confirm cancellation',
        onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            const { booking } = await api.cancelHotelBooking({ bookingId: trip.id });
            onCancelled(booking);
          } catch (error) {
            const apiError = toApiError(error);
            holder.replaceChildren(refusalNode(apiError, () => holder.replaceWith(cancelControl(trip, onCancelled)), '#/trips'));
          }
        },
      }),
    );
  });
  return holder;
}

// A hotel booking as the customer sees it, with its lead guest and the facts GO holds.
export function hotelTripNode(trip, onChanged = () => {}) {
  const lapsed = trip.status === 'expired';
  const node = el('div', { class: 'trip' }, [
    el('p', { class: 'flag', text: 'Hotel · development fixture' }),
    el('h1', { text: HOTEL_HEADINGS[trip.status] ?? 'Status not available in this build' }),
    notice(trip.statusReason, lapsed ? 'warning' : 'info'),
    fixtureNotice(),
    el('dl', { class: 'facts' }, [
      el('dt', { text: 'Property confirmation' }), el('dd', { text: 'Not confirmed by the hotel' }),
      el('dt', { text: 'Payment' }), el('dd', { text: 'No payment taken' }),
      ...(trip.holdExpiresAtUtc && trip.status === 'quoted'
        ? [el('dt', { text: 'Room held until' }), el('dd', { text: lagosTime(trip.holdExpiresAtUtc) })]
        : []),
      el('dt', { text: 'Total' }), el('dd', { text: money(trip.amountMinor, trip.currency) }),
    ]),
    el('h2', { text: 'Hotel and room' }),
    el('dl', { class: 'facts' }, [
      el('dt', { text: 'Hotel' }), el('dd', { text: `${trip.property.name}${trip.property.city ? `, ${trip.property.city}` : ''}` }),
      el('dt', { text: 'Room' }), el('dd', { text: trip.room.name }),
      el('dt', { text: 'Dates' }), el('dd', { text: `${dateLabel(trip.stay.checkIn)} to ${dateLabel(trip.stay.checkOut)} (${nightsWord(trip.stay.nights)})` }),
      el('dt', { text: 'Rooms and guests' }), el('dd', { text: `${roomsWord(trip.stay.rooms)}, ${guestsWord(trip.stay.adults, trip.stay.childAges.length)}` }),
      el('dt', { text: 'Lead guest' }), el('dd', { text: trip.leadGuest ? `${trip.leadGuest.firstName} ${trip.leadGuest.lastName}` : 'Not shown' }),
    ]),
    el('h2', { text: 'Cancellation' }),
    el('p', { text: trip.cancellation }),
    el('h2', { text: 'What this means' }),
    el('ul', {}, (trip.notes ?? []).map((line) => el('li', { text: line }))),
    trip.status === 'quoted' ? cancelControl(trip, (updated) => {
      node.replaceWith(hotelTripNode(updated, onChanged));
      setFlash('Your room hold was cancelled. Nothing was paid or confirmed with the hotel.');
      onChanged(updated);
    }) : null,
    el('p', {}, [link('#/trips', 'Your trips'), ' · ', link('#/hotels', 'Find a hotel')]),
  ].filter(Boolean));
  return node;
}
