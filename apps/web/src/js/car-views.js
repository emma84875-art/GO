// Car rental views: search by pickup and return place and time, filter and sort, the vehicle page with its terms, the driver
// step, the review with a 15-minute hold, the booking, the trip view and cancellation. Plain DOM, text via textContent.
// Every vehicle, branch, rule and price comes from the API. The browser holds no fixture data and applies no rental rule of
// its own: eligibility (age, licence, countries, additional drivers) is whatever the API's policy says, and the API's answer
// is the one shown. Driver details stay in memory for this page session only. They are never put in a URL, storage or log.
//
// Truthful status: a vehicle is held for 15 minutes. This build takes no payment, does not confirm the vehicle with a rental
// provider and sends nothing to one. Each view says so.

import config from '../config.js';
import { unavailableBookingControl } from './preview.js';
import { el } from './dom.js';
import { api } from './api.js';
import { ApiError } from './api-client.js';
import { branchTimeText, calendarDate, holdEndsText } from './car-time.js';
import { formatMoney } from '../vendor/packages/core/src/money.js';
import {
  accessToken,
  clearCarSelection,
  getCarSelection,
  requestRender,
  setDevSession,
  setFlash,
  startCarSelection,
  updateCarSelection,
} from './journey-state.js';

export const CAR_FIXTURE_NOTICE = 'Sample inventory. Vehicles, branches, rules and prices here are simulated, not live. Nothing is booked.';
const NOT_CONNECTED = 'Car rentals are not connected in this build. GO does not show vehicles or prices it cannot hold.';
const NAME = /^[\p{L}\p{M}][\p{L}\p{M} '.-]{0,49}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const SEARCH_FIELDS = ['location', 'returnLocation', 'pickupDate', 'pickupTime', 'returnDate', 'returnTime'];
const CATEGORY_LABELS = { economy: 'Economy', compact: 'Compact', suv: 'SUV', people_carrier: 'People carrier' };
const SORT_LABELS = { price: 'Lowest price', capacity: 'Most seats', category: 'Category' };
const COUNTRY_NAMES = { NG: 'Nigeria', GB: 'United Kingdom' };
const TRIP_HEADINGS = {
  quoted: 'Vehicle held. Not paid, not confirmed by a rental provider.',
  cancelled: 'Cancelled. Nothing was paid, so nothing is owed.',
  expired: 'The hold ended before payment. Search again for current vehicles.',
};

let locationsCache = null; // branches the API listed, kept for the page session only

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

function dateLabel(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function todayInLagos() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function carHash(path, params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null && value !== false));
  const text = query.toString();
  return text ? `#/${path}?${text}` : `#/${path}`;
}

function searchParamsOf(params) {
  return Object.fromEntries(SEARCH_FIELDS.map((key) => [key, params[key] ?? '']));
}

function hasSearch(params) {
  return SEARCH_FIELDS.every((key) => (params[key] ?? '') !== '');
}

function toApiError(error) {
  return error instanceof ApiError ? error : new ApiError(0, 'network', 'We could not reach GO. Check your connection and try again.');
}

// The API groups some messages by driver (for example { drivers: { lead: 'text' } }). Every text is shown, in order.
function flatMessages(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(flatMessages);
  return [];
}

function refusalNode(error, retry, searchHref) {
  if (error.status === 401) return signInPrompt();
  const nodes = [notice(error.message, error.status === 0 || error.status === 503 ? 'warning' : 'error')];
  const messages = flatMessages(error.errors);
  if (messages.length > 0) nodes.push(el('ul', {}, messages.map((message) => el('li', { text: message }))));
  const ended = error.status === 409 && ['offer_not_bookable', 'sold_out', 'hold_expired', 'quote_used'].includes(error.code);
  if (ended) nodes.push(el('p', {}, [link(searchHref, 'Search for current vehicles')]));
  else if (error.status === 0 || error.status === 503) nodes.push(el('p', {}, [el('button', { type: 'button', class: 'secondary', text: 'Try again', onclick: retry })]));
  return el('div', { class: 'card' }, nodes);
}

function signInPrompt() {
  const children = [
    notice('Sign in to hold this vehicle for 15 minutes. Your selection is kept while this page stays open.', 'info'),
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

function locationOptions(locations, selected) {
  return locations.map((place) => el('option', {
    value: place.id,
    selected: place.id === selected ? 'selected' : null,
    text: `${place.name}, ${place.city}`,
  }));
}

async function loadLocations() {
  if (locationsCache) return locationsCache;
  const data = await api.carRentalLocations();
  locationsCache = data.locations;
  return locationsCache;
}

// ---- Search ----------------------------------------------------------------------------------------------------------

function searchForm(params, locations) {
  const same = params.returnLocation === '' || params.returnLocation === params.location;
  const pickup = el('select', { id: 'car-location', name: 'location', required: 'required' }, [
    el('option', { value: '', text: 'Choose a pickup branch' }),
    ...locationOptions(locations, params.location),
  ]);
  const returnSame = el('input', { id: 'car-return-same', type: 'checkbox', checked: same ? 'checked' : null });
  const returnPlace = el('select', { id: 'car-return-location', name: 'returnLocation', disabled: same ? 'disabled' : null }, [
    el('option', { value: '', text: 'Choose a return branch' }),
    ...locationOptions(locations, params.returnLocation),
  ]);
  returnSame.addEventListener('change', () => {
    returnPlace.disabled = returnSame.checked;
  });
  const field = (id, label, input) => el('div', { class: 'field' }, [el('label', { for: id, text: label }), input]);
  const pickupDate = el('input', { id: 'car-pickup-date', type: 'date', name: 'pickupDate', value: params.pickupDate || '', min: todayInLagos(), required: 'required' });
  const pickupTime = el('input', { id: 'car-pickup-time', type: 'time', name: 'pickupTime', value: params.pickupTime || '10:00', required: 'required' });
  const returnDate = el('input', { id: 'car-return-date', type: 'date', name: 'returnDate', value: params.returnDate || '', min: todayInLagos(), required: 'required' });
  const returnTime = el('input', { id: 'car-return-time', type: 'time', name: 'returnTime', value: params.returnTime || '10:00', required: 'required' });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  return el('form', {
    class: 'car-search-form',
    novalidate: 'novalidate',
    'aria-label': 'Search car rentals',
    onsubmit: (event) => {
      event.preventDefault();
      const values = {
        location: pickup.value,
        returnLocation: returnSame.checked ? pickup.value : returnPlace.value,
        pickupDate: pickupDate.value,
        pickupTime: pickupTime.value,
        returnDate: returnDate.value,
        returnTime: returnTime.value,
      };
      if (values.location === '') error.textContent = 'Choose a pickup branch.';
      else if (values.returnLocation === '') error.textContent = 'Choose a return branch.';
      else if (!DATE.test(values.pickupDate) || !DATE.test(values.returnDate)) error.textContent = 'Enter the pickup and return dates.';
      else if (!TIME.test(values.pickupTime) || !TIME.test(values.returnTime)) error.textContent = 'Enter the pickup and return times.';
      else {
        location.hash = carHash('car-rentals', values);
        return;
      }
      error.hidden = false;
    },
  }, [
    el('h2', { text: 'Where and when' }),
    field('car-location', 'Pickup branch', pickup),
    el('div', { class: 'field field-check' }, [returnSame, el('label', { for: 'car-return-same', text: 'Return to the same branch' })]),
    field('car-return-location', 'Return branch', returnPlace),
    el('div', { class: 'field-row' }, [
      field('car-pickup-date', 'Pickup date', pickupDate),
      field('car-pickup-time', 'Pickup time', pickupTime),
    ]),
    el('div', { class: 'field-row' }, [
      field('car-return-date', 'Return date', returnDate),
      field('car-return-time', 'Return time', returnTime),
    ]),
    error,
    el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'primary', text: 'Search vehicles' })]),
  ]);
}

function filterBar(params) {
  const select = (id, label, options, value) => el('div', { class: 'field' }, [
    el('label', { for: id, text: label }),
    el('select', { id, name: id.replace('car-filter-', '') }, options.map(([val, text]) => el('option', { value: val, selected: val === value ? 'selected' : null, text }))),
  ]);
  const category = select('car-filter-category', 'Category', [['', 'All categories'], ...Object.entries(CATEGORY_LABELS)], params.category || '');
  const transmission = select('car-filter-transmission', 'Transmission', [['any', 'Any'], ['manual', 'Manual'], ['automatic', 'Automatic']], params.transmission || 'any');
  const seats = select('car-filter-minSeats', 'Seats (at least)', [['', 'Any'], ['2', '2'], ['4', '4'], ['5', '5'], ['7', '7']], params.minSeats || '');
  const maxTotal = el('input', { id: 'car-filter-maxTotal', type: 'number', name: 'maxTotal', min: '1', step: '1', value: params.maxTotal || '', placeholder: 'No limit' });
  const available = el('input', { id: 'car-filter-availableOnly', type: 'checkbox', name: 'availableOnly', checked: params.availableOnly === '1' ? 'checked' : null });
  const sort = select('car-filter-sort', 'Sort by', Object.entries(SORT_LABELS), params.sort || 'price');
  return el('form', {
    class: 'car-filters',
    'aria-label': 'Filter and sort vehicles',
    onsubmit: (event) => {
      event.preventDefault();
      const next = searchParamsOf(params);
      const data = new FormData(event.currentTarget);
      next.category = String(data.get('category') ?? '');
      next.transmission = String(data.get('transmission') ?? 'any');
      next.minSeats = String(data.get('minSeats') ?? '');
      next.maxTotal = String(data.get('maxTotal') ?? '').trim();
      next.availableOnly = data.get('availableOnly') ? '1' : '';
      next.sort = String(data.get('sort') ?? 'price');
      location.hash = carHash('car-rentals', next);
    },
  }, [
    category, transmission, seats,
    el('div', { class: 'field' }, [el('label', { for: 'car-filter-maxTotal', text: 'Maximum total (major units)' }), maxTotal]),
    el('div', { class: 'field field-check' }, [available, el('label', { for: 'car-filter-availableOnly', text: 'Available only' })]),
    sort,
    el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'secondary', text: 'Apply filters' })]),
  ]);
}

function vehicleCard(item, params) {
  const href = carHash('car-rentals/vehicle', { ...searchParamsOf(params), model: item.modelId });
  return el('li', { class: 'card car-card' }, [
    el('p', { class: 'flag', text: `${CATEGORY_LABELS[item.category] ?? item.category} · sample` }),
    el('h2', {}, [link(href, item.name)]),
    el('p', { class: 'help', text: `${item.transmission === 'automatic' ? 'Automatic' : 'Manual'} · ${item.seats} seats · ${item.luggage} bags · ${item.doors} doors` }),
    el('p', {}, [
      el('strong', { text: `From ${money(item.basePrice.totalMinor, item.currency)}` }),
      el('span', { class: 'help', text: ` for ${item.basePrice.billableDays === 1 ? '1 day' : `${item.basePrice.billableDays} days`}, before full cover and any young driver fee` }),
    ]),
    el('p', { class: 'help', text: `Deposit ${money(item.deposit.amountMinor, item.currency)} held on the card at pickup · ${item.free === 0 ? 'Few left' : `${item.free} available`}` }),
    el('p', {}, [link(href, 'View vehicle and terms')]),
  ]);
}

function resultsNode(data, params) {
  const { results, notOffered = 0 } = data;
  const nodes = [];
  if (notOffered > 0) {
    nodes.push(notice(`${notOffered} ${notOffered === 1 ? 'vehicle is' : 'vehicles are'} not offered for these dates or sold out.`, 'info'));
  }
  if (results.length === 0) {
    nodes.push(el('div', { class: 'card empty-state' }, [
      el('h2', { text: 'No vehicles match' }),
      el('p', { text: 'Try another category, remove a filter, or change the dates.' }),
      el('p', {}, [link(carHash('car-rentals', { ...searchParamsOf(params), sort: params.sort || '' }), 'Clear the filters')]),
    ]));
    return nodes;
  }
  nodes.push(el('p', { class: 'help', text: `${results.length} ${results.length === 1 ? 'vehicle' : 'vehicles'} available` }));
  nodes.push(el('ul', { class: 'car-list' }, results.map((item) => vehicleCard(item, params))));
  return nodes;
}

export function viewCarSearch(params = {}) {
  const page = el('section', { class: 'journey-page car-page' }, [el('h1', { text: 'Rent a car' })]);
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  const slot = el('div', { class: 'car-search-body', 'aria-live': 'polite' }, [notice('Loading branches…', 'info')]);
  page.append(slot);
  // Only the latest load may draw: an earlier search that answers late must not replace the page the person now sees.
  let latest = 0;
  const load = async () => {
    const attempt = ++latest;
    slot.replaceChildren(notice('Loading branches…', 'info'));
    try {
      const locations = await loadLocations();
      if (attempt !== latest) return;
      const nodes = [el('p', { class: 'flag', text: 'Sample inventory' }), el('p', { class: 'help', text: CAR_FIXTURE_NOTICE }), searchForm(params, locations)];
      if (hasSearch(params)) nodes.push(...(await searchNodes(params)));
      if (attempt !== latest) return;
      slot.replaceChildren(...nodes);
    } catch (error) {
      if (attempt !== latest) return;
      slot.replaceChildren(refusalNode(toApiError(error), load, '#/car-rentals'));
    }
  };
  async function searchNodes(current) {
    try {
      const data = await api.searchCarRentals({ ...current });
      // The data attributes name the filters these results were drawn with, so a check can tell this page from the last one.
      return [el('div', { class: 'car-results', 'data-sort': current.sort || 'price', 'data-transmission': current.transmission || 'any' }, [filterBar(current), ...resultsNode(data, current)])];
    } catch (error) {
      return [refusalNode(toApiError(error), load, '#/car-rentals')];
    }
  }
  load();
  return page;
}

// ---- Vehicle and terms -----------------------------------------------------------------------------------------------

function termsNode(data) {
  const { terms, vehicle } = data;
  const rows = [
    ['Mileage', terms.mileagePolicy],
    ['Fuel', terms.fuelPolicy],
    ['Deposit', `${money(terms.deposit.amountMinor, terms.deposit.currency)}. ${terms.deposit.note}`],
    ['Excess', `${money(terms.excess.amountMinor, terms.excess.currency)}. ${terms.excess.note}`],
    ['Basic cover', terms.insurance.basic],
    ['Full cover', `${money(terms.insurance.fullCover.perDayMinor, terms.insurance.fullCover.currency)} a day (${money(terms.insurance.fullCover.totalMinor, terms.insurance.fullCover.currency)} for this rental). Optional.`],
    ['Cancellation', terms.cancellation],
    ['Vehicle', `${vehicle.name}, ${vehicle.seats} seats, ${vehicle.luggage} bags, ${vehicle.doors} doors`],
  ];
  return el('dl', { class: 'terms' }, rows.flatMap(([term, detail]) => [el('dt', { text: term }), el('dd', { text: detail })]));
}

function driverRulesNode(drivers) {
  const items = [
    `Minimum age ${drivers.minimumAge}.`,
    `Licence held for at least ${drivers.minimumLicenceMonths} months.`,
    `Licence issued in ${drivers.licenceCountries.map((code) => COUNTRY_NAMES[code] ?? code).join(' or ')}.`,
    `Up to ${drivers.maxDrivers} ${drivers.maxDrivers === 1 ? 'driver' : 'drivers'} in total.`,
  ];
  if (drivers.youngDriver) {
    items.push(`Drivers aged ${drivers.youngDriver.fromAge} to ${drivers.youngDriver.toAge} pay a young driver fee of ${money(drivers.youngDriver.perDayMinor, drivers.youngDriver.currency)} a day.`);
  }
  return el('div', { class: 'card driver-rules' }, [el('h2', { text: 'Who can drive' }), el('ul', {}, items.map((text) => el('li', { text })))]);
}

export function viewCarVehicle(params = {}) {
  const page = el('section', { class: 'journey-page car-page' }, [el('h1', { text: 'Vehicle and terms' })]);
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  if (!hasSearch(params) || !params.model) {
    page.append(notice('Search for a vehicle first.', 'info'), el('p', {}, [link('#/car-rentals', 'Rent a car')]));
    return page;
  }
  const slot = el('div', { 'aria-live': 'polite' }, [notice('Loading the vehicle…', 'info')]);
  page.append(slot);
  const searchHref = carHash('car-rentals', searchParamsOf(params));
  let latest = 0;
  const load = async () => {
    const attempt = ++latest;
    slot.replaceChildren(notice('Loading the vehicle…', 'info'));
    try {
      const data = await api.getCarVehicle({ ...searchParamsOf(params), model: params.model });
      if (attempt !== latest) return;
      const fullCover = el('input', { id: 'car-full-cover', type: 'checkbox' });
      const choose = el('button', {
        type: 'button',
        class: 'primary',
        text: 'Choose this vehicle',
        onclick: () => {
          clearCarSelection();
          startCarSelection({
            search: data.search,
            modelId: data.vehicle.modelId,
            vehicle: data.vehicle,
            terms: data.terms,
            fullCover: fullCover.checked,
          });
          location.hash = carHash('car-rentals/driver', {});
        },
      });
      slot.replaceChildren(
        el('p', { class: 'flag', text: 'Sample inventory' }),
        el('h2', { text: data.vehicle.name }),
        el('p', { class: 'help', text: `${CATEGORY_LABELS[data.vehicle.category] ?? data.vehicle.category} · ${data.vehicle.transmission === 'automatic' ? 'Automatic' : 'Manual'} · ${dateLabel(data.search.pickupDate)} to ${dateLabel(data.search.returnDate)}` }),
        termsNode(data),
        el('div', { class: 'card' }, [
          el('p', {}, [strongPrice(data)]),
          el('div', { class: 'field field-check' }, [fullCover, el('label', { for: 'car-full-cover', text: `Add full cover (${money(data.terms.insurance.fullCover.totalMinor, data.terms.insurance.fullCover.currency)} for this rental)` })]),
          el('p', { class: 'help', text: 'The young driver fee, if it applies, is added once the drivers are entered. Nothing is paid now.' }),
          el('div', { class: 'actions' }, [choose, link(searchHref, 'Back to vehicles')]),
        ]),
        driverRulesNode(data.terms.drivers),
      );
    } catch (error) {
      if (attempt !== latest) return;
      slot.replaceChildren(refusalNode(toApiError(error), load, searchHref));
    }
  };
  load();
  return page;
}

function strongPrice(data) {
  const base = data.vehicle.basePrice;
  return el('strong', { text: `From ${money(base.totalMinor, base.currency)} for ${base.billableDays === 1 ? '1 day' : `${base.billableDays} days`}` });
}

// ---- Drivers -----------------------------------------------------------------------------------------------------------

function driverFields(prefix, role, countries) {
  const input = (name, type, extra = {}) => el('input', { id: `${prefix}-${name}`, name, type, ...extra });
  const fields = {
    firstName: input('firstName', 'text', { maxlength: '50', autocomplete: role === 'lead' ? 'given-name' : 'off', required: 'required' }),
    lastName: input('lastName', 'text', { maxlength: '50', autocomplete: role === 'lead' ? 'family-name' : 'off', required: 'required' }),
    dateOfBirth: input('dateOfBirth', 'date', { required: 'required', max: todayInLagos(), autocomplete: 'off' }),
    licenceNumber: input('licenceNumber', 'text', { maxlength: '20', autocomplete: 'off', required: 'required' }),
    licenceCountry: el('select', { id: `${prefix}-licenceCountry`, name: 'licenceCountry', required: 'required' }, [
      el('option', { value: '', text: 'Choose a country' }),
      ...countries.map((code) => el('option', { value: code, text: COUNTRY_NAMES[code] ?? code })),
    ]),
    licenceIssuedOn: input('licenceIssuedOn', 'date', { required: 'required', max: todayInLagos(), autocomplete: 'off' }),
    licenceExpiresOn: input('licenceExpiresOn', 'date', { required: 'required', autocomplete: 'off' }),
  };
  const labels = {
    firstName: 'First name', lastName: 'Last name', dateOfBirth: 'Date of birth', licenceNumber: 'Licence number',
    licenceCountry: 'Licence country', licenceIssuedOn: 'Licence issue date', licenceExpiresOn: 'Licence expiry date',
  };
  return Object.entries(fields).map(([name, control]) => el('div', { class: 'field' }, [
    el('label', { for: `${prefix}-${name}`, text: labels[name] }),
    control,
  ]));
}

function readDriver(fieldset, role) {
  const value = (name) => String(fieldset.querySelector(`[name="${name}"]`)?.value ?? '').trim();
  return {
    role,
    firstName: value('firstName'),
    lastName: value('lastName'),
    dateOfBirth: value('dateOfBirth'),
    licenceNumber: value('licenceNumber').replace(/\s+/g, ' ').toUpperCase(),
    licenceCountry: value('licenceCountry'),
    licenceIssuedOn: value('licenceIssuedOn'),
    licenceExpiresOn: value('licenceExpiresOn'),
  };
}

// Only presence is checked here. Formats, age, licence period, countries and driver counts are checked by the API, against
// the rules of this vehicle's provider and class, and its answer is shown.
function localDriverProblem(driver) {
  if (driver.firstName.length < 2 || !NAME.test(driver.firstName)) return 'Enter the first name, as it appears on the licence.';
  if (driver.lastName.length < 2 || !NAME.test(driver.lastName)) return 'Enter the last name, as it appears on the licence.';
  if (!DATE.test(driver.dateOfBirth)) return 'Enter the date of birth.';
  if (driver.licenceNumber === '') return 'Enter the licence number as printed on the licence.';
  if (!/^[A-Za-z0-9]{5,20}$/.test(driver.licenceNumber.trim())) return 'Enter the licence number, 5 to 20 letters or digits.';
  if (driver.licenceCountry === '') return 'Choose the country that issued the licence.';
  if (!DATE.test(driver.licenceIssuedOn)) return 'Enter the licence issue date.';
  if (!DATE.test(driver.licenceExpiresOn)) return 'Enter the licence expiry date.';
  return '';
}

export function viewCarDriver() {
  const sel = getCarSelection();
  const page = el('section', { class: 'journey-page car-page' }, [el('h1', { text: 'Drivers' })]);
  if (!sel) {
    page.append(notice('Your vehicle selection is not here any more. Search again to choose a vehicle.', 'warning'), el('p', {}, [link('#/car-rentals', 'Rent a car')]));
    return page;
  }
  const countries = sel.terms.drivers.licenceCountries;
  const maxDrivers = sel.terms.drivers.maxDrivers;
  const list = el('div', { class: 'driver-list' });
  const error = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const addButton = el('button', { type: 'button', class: 'secondary', text: 'Add another driver' });
  const count = { value: 0 };
  const addDriver = (role, values) => {
    count.value += 1;
    const prefix = `driver-${count.value}`;
    const fieldset = el('fieldset', { class: 'card driver-fieldset', 'data-role': role }, [
      el('legend', { text: role === 'lead' ? 'Lead renter' : `Additional driver ${count.value - 1}` }),
      ...driverFields(prefix, role, countries),
    ]);
    if (role === 'additional') {
      fieldset.append(el('button', {
        type: 'button',
        class: 'secondary',
        text: 'Remove this driver',
        onclick: () => {
          fieldset.remove();
          addButton.disabled = false;
        },
      }));
    }
    list.append(fieldset);
    if (values) {
      for (const [name, value] of Object.entries(values)) {
        const control = fieldset.querySelector(`[name="${name}"]`);
        if (control) control.value = value;
      }
    }
    addButton.disabled = list.querySelectorAll('fieldset').length >= maxDrivers;
  };
  addButton.addEventListener('click', () => addDriver('additional'));
  addDriver('lead', sel.drivers?.[0] ?? null);
  (sel.drivers ?? []).slice(1).forEach((driver) => addDriver('additional', driver));
  addButton.disabled = list.querySelectorAll('fieldset').length >= maxDrivers;

  page.append(
    el('p', { class: 'flag', text: 'Sample inventory' }),
    el('p', { class: 'help', text: `${sel.vehicle.name} · ${dateLabel(sel.search.pickupDate)} to ${dateLabel(sel.search.returnDate)}` }),
    el('p', { class: 'help', text: 'Enter each driver exactly as it appears on their licence. Details are kept on this page only and are sent to GO once, to hold the vehicle.' }),
    driverRulesNode(sel.terms.drivers),
    el('form', {
      class: 'driver-form',
      novalidate: 'novalidate',
      'aria-label': 'Driver details',
      onsubmit: (event) => {
        event.preventDefault();
        const fieldsets = [...list.querySelectorAll('fieldset')];
        const drivers = fieldsets.map((fieldset) => readDriver(fieldset, fieldset.dataset.role));
        for (const [index, driver] of drivers.entries()) {
          const problem = localDriverProblem(driver);
          if (problem) {
            error.textContent = `${index === 0 ? 'Lead renter' : `Driver ${index + 1}`}: ${problem}`;
            error.hidden = false;
            fieldsets[index].querySelector('input, select')?.focus();
            return;
          }
        }
        updateCarSelection({ drivers, quote: null, quoteKey: null, bookingKey: null });
        location.hash = carHash('car-rentals/review', {});
      },
    }, [
      list,
      addButton,
      error,
      el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'primary', text: 'Review this vehicle' }), link(carHash('car-rentals/vehicle', { ...searchParamsOf(sel.search), model: sel.modelId }), 'Back to terms')]),
    ]),
  );
  return page;
}

// ---- Review and hold ----------------------------------------------------------------------------------------------------

function breakdownNode(lines, currency) {
  return el('table', { class: 'breakdown' }, [
    el('tbody', {}, lines.map((line) => el('tr', {}, [el('th', { scope: 'row', text: line.label }), el('td', { text: money(line.amountMinor, currency) })]))),
  ]);
}

function quoteNode(quote, sel, onBook) {
  const rental = quote.rental;
  return el('div', { class: 'card car-quote' }, [
    el('p', { class: 'flag', text: quote.status === 'sample' ? 'Sample price · not held' : 'Held for 15 minutes' }),
    el('h2', { text: rental.modelName }),
    el('p', { class: 'help', text: `${rental.pickupLocation}: ${branchTimeText(rental.pickupLocal)}. Return to ${rental.returnLocation}: ${branchTimeText(rental.returnLocal)}.` }),
    breakdownNode(quote.breakdown, quote.currency),
    el('p', {}, [el('strong', { text: `Total ${money(quote.amountMinor, quote.currency)}` })]),
    quote.status === 'sample'
      ? el('p', { class: 'help', text: 'Sample quote only. This vehicle is not held, reserved or confirmed. Nothing is booked.' })
      : el('p', { class: 'help', text: `Hold ends at ${holdEndsText(quote.holdEndsLocal)}. Nothing is paid now. The vehicle is not confirmed by a rental provider.` }),
    el('div', { class: 'actions' }, [
      quote.status === 'sample'
        ? unavailableBookingControl()
        : el('button', { type: 'button', class: 'primary', text: 'Hold this vehicle', onclick: onBook }),
      link(carHash('car-rentals/driver', {}), 'Change drivers'),
    ]),
  ]);
}

export function viewCarReview() {
  const sel = getCarSelection();
  const page = el('section', { class: 'journey-page car-page' }, [el('h1', { text: 'Review your vehicle' })]);
  if (!sel) {
    page.append(notice('Your vehicle selection is not here any more. Search again to choose a vehicle.', 'warning'), el('p', {}, [link('#/car-rentals', 'Rent a car')]));
    return page;
  }
  if (!sel.drivers) {
    page.append(notice('Add the drivers first.', 'info'), el('p', {}, [link('#/car-rentals/driver', 'Drivers')]));
    return page;
  }
  page.append(el('p', { class: 'help', text: `${sel.vehicle.name} · ${sel.drivers.length} ${sel.drivers.length === 1 ? 'driver' : 'drivers'}` }));
  const lead = sel.drivers[0];
  if (lead?.firstName) page.append(el('p', { class: 'help', text: `Lead renter: ${lead.firstName} ${lead.lastName}` }));
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  // The sign-in prompt guards a real hold. Sample mode holds nothing, so it does not ask for sign-in.
  if (config.API_BASE_URL && !accessToken()) {
    page.append(signInPrompt());
    return page;
  }
  const body = el('div', { class: 'review-body', 'aria-live': 'polite' });
  page.append(body);
  if (sel.quote) {
    body.replaceChildren(quoteNode(sel.quote, sel, () => createBooking(body)));
    return page;
  }
  holdVehicle(body);
  return page;
}

function driverPayload(drivers) {
  return drivers.map((driver) => ({ ...driver }));
}

// Creates the hold once per selection. A retry reuses the key, so a repeated tap returns the same hold.
function holdVehicle(body) {
  const sel = getCarSelection();
  body.replaceChildren(notice('Holding this vehicle…', 'info'));
  const key = sel.quoteKey ?? newKey('cquote');
  updateCarSelection({ quoteKey: key });
  api.createCarQuote({ search: searchParamsOf(sel.search), model: sel.modelId, fullCover: sel.fullCover, drivers: driverPayload(sel.drivers), idempotencyKey: key })
    .then(({ quote }) => {
      if (!body.isConnected) return;
      updateCarSelection({ quote });
      body.replaceChildren(quoteNode(quote, getCarSelection(), () => createBooking(body)));
    })
    .catch((error) => {
      if (!body.isConnected) return;
      const apiError = toApiError(error);
      if (apiError.status === 409 || apiError.status === 422) updateCarSelection({ quoteKey: null });
      body.replaceChildren(refusalNode(apiError, () => holdVehicle(body), carHash('car-rentals', searchParamsOf(sel.search))));
    });
}

function createBooking(body) {
  const sel = getCarSelection();
  if (!sel?.quote) return;
  const key = sel.bookingKey ?? newKey('cbook');
  updateCarSelection({ bookingKey: key });
  body.replaceChildren(notice('Booking this vehicle…', 'info'));
  api.createCarBooking({ quoteId: sel.quote.id, drivers: driverPayload(sel.drivers), idempotencyKey: key })
    .then(({ booking }) => {
      clearCarSelection();
      setFlash('Your vehicle is held. Nothing is paid and the rental provider has not confirmed it yet.');
      location.hash = `#/trip?id=${encodeURIComponent(booking.id)}`;
    })
    .catch((error) => {
      if (!body.isConnected) return;
      const apiError = toApiError(error);
      if (['hold_expired', 'quote_used', 'idempotency_conflict', 'offer_not_bookable'].includes(apiError.code)) {
        updateCarSelection({ quote: null, quoteKey: null, bookingKey: null });
      }
      if (apiError.status !== 0 && apiError.status !== 503) updateCarSelection({ bookingKey: null });
      body.replaceChildren(refusalNode(apiError, () => createBooking(body), carHash('car-rentals', searchParamsOf(sel.search))));
    });
}

// ---- Trips ---------------------------------------------------------------------------------------------------------------

export function carTripCard(trip) {
  const place = trip.rental.pickupLocation ?? 'Car rental';
  return el('li', { class: 'card trip-card car-trip-card' }, [
    el('p', { class: 'flag', text: 'Car rental · sample' }),
    el('h2', {}, [link(`#/trip?id=${encodeURIComponent(trip.id)}`, `${trip.rental.modelName ?? 'Vehicle'} from ${place}`)]),
    el('p', { text: TRIP_HEADINGS[trip.status] ?? 'Status not available in this build' }),
    el('p', { class: 'help', text: `${calendarDate(trip.rental.pickupLocal.date)} to ${calendarDate(trip.rental.returnLocal.date)} · ${trip.driverCount} ${trip.driverCount === 1 ? 'driver' : 'drivers'}` }),
  ]);
}

function cancelCarControl(trip) {
  // Two steps, with no browser dialog: the first reveals the consequence, the second cancels.
  const holder = el('div', { class: 'cancel-control' }, [
    el('p', { class: 'help', text: 'Cancelling releases this vehicle. Nothing has been paid, so nothing is refunded.' }),
  ]);
  const start = el('button', { type: 'button', class: 'secondary', text: 'Cancel this vehicle hold' });
  start.addEventListener('click', () => {
    start.remove();
    const confirm = el('button', { type: 'button', class: 'primary', text: 'Confirm cancellation' });
    confirm.addEventListener('click', () => {
      confirm.disabled = true;
      api.cancelCarBooking({ bookingId: trip.id })
        .then(() => {
          holder.replaceChildren(el('h3', { text: 'Vehicle hold cancelled' }), notice('This vehicle hold is cancelled. Nothing was paid.', 'info'));
        })
        .catch((error) => {
          confirm.disabled = false;
          holder.append(refusalNode(toApiError(error), () => confirm.click(), '#/trips'));
        });
    });
    holder.append(el('div', { class: 'actions' }, [confirm]));
  });
  holder.append(el('div', { class: 'actions' }, [start]));
  return holder;
}

export function carTripNode(trip) {
  const rental = trip.rental;
  const nodes = [
    el('p', { class: 'flag', text: 'Sample inventory' }),
    el('h2', { text: rental.modelName ?? 'Vehicle' }),
    el('p', { text: TRIP_HEADINGS[trip.status] ?? 'Status not available in this build' }),
    el('p', { class: 'help', text: `${rental.pickupLocation} to ${rental.returnLocation}${rental.oneWay ? ' (one way)' : ''}` }),
    el('p', { class: 'help', text: `Pickup ${branchTimeText(rental.pickupLocal)} · return ${branchTimeText(rental.returnLocal)}` }),
  ];
  if (trip.leadDriver) nodes.push(el('p', { text: `Lead renter: ${trip.leadDriver.firstName} ${trip.leadDriver.lastName}` }));
  nodes.push(el('p', { class: 'help', text: `${trip.driverCount} ${trip.driverCount === 1 ? 'driver' : 'drivers'} · ${rental.billableDays} ${rental.billableDays === 1 ? 'day' : 'days'}` }));
  if (trip.breakdown) nodes.push(breakdownNode(trip.breakdown, trip.currency));
  nodes.push(el('p', {}, [el('strong', { text: `Total ${money(trip.amountMinor, trip.currency)}` })]));
  nodes.push(el('p', { class: 'help', text: 'Nothing is paid. No payment has been taken, and the rental provider has not confirmed this vehicle.' }));
  if (trip.status === 'quoted') nodes.push(cancelCarControl(trip));
  return el('article', { class: 'card car-trip' }, nodes);
}
