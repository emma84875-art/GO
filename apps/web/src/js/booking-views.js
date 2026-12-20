// Flight booking views: passenger details, the quote review with its price breakdown, booking creation, and the
// trips list and detail. Plain DOM with textContent only. Every price, status and booking fact comes from the API.
//
// Truthful status: GO holds a price for 15 minutes, but this build takes no payment, does not book with an airline
// and issues no tickets. Each view says so, and the trip page shows the three facts the API reports.

import config from '../config.js';
import { el } from './dom.js';
import { hotelTripCard, hotelTripNode } from './hotel-views.js';
import { carTripCard, carTripNode } from './car-views.js';
import { ApiError } from './api-client.js';
import { paramsFromInput, todayInLagos } from './flight-logic.js';
import { formatMoney } from '../vendor/packages/core/src/money.js';
import {
  accessToken,
  clearSelection,
  getSelection,
  requestRender,
  setDevSession,
  setFlash,
  startSelection,
  takeFlash,
  updateSelection,
} from './journey-state.js';

const LAGOS = 'Africa/Lagos';
const NOT_CONNECTED = 'Booking is not connected in this build. GO does not show prices it cannot book.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASSENGER_LABELS = { adult: 'Adult (12+)', child: 'Child (2 to 11)', infant: 'Infant (under 2)' };
const CONFIRMATION_TEXT = { not_confirmed: 'Not confirmed by the airline' };
const PAYMENT_TEXT = { not_taken: 'No payment taken' };
const TICKET_TEXT = { not_issued: 'No tickets issued' };

export { api } from './api.js';
import { api } from './api.js';

function notice(text, kind = 'info') {
  return el('p', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status', text });
}

function link(href, text) {
  return el('a', { href, text });
}

function newKey(prefix) {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

// A local time for a UTC instant in the place where it happens, or Lagos time when the zone is unknown.
function localStamp(utc, zone = LAGOS) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(utc));
  } catch {
    return utc;
  }
}

function journeyLabel(index, count, tripType) {
  if (count === 1) return 'Your flight';
  // Only a round trip has an outbound and a return. Two legs of a multi-city trip are journeys in order.
  if (count === 2 && tripType !== 'multi_city') return index === 0 ? 'Outbound' : 'Return';
  return `Journey ${index + 1}`;
}

function itineraryNode(journeys, tripType) {
  return el('div', { class: 'itinerary' }, (journeys ?? []).map((segments, index) => el('section', { class: 'journey-summary' }, [
    el('h3', { text: journeyLabel(index, journeys.length, tripType) }),
    el('ul', {}, segments.map((segment) => el('li', {
      text: `${segment.origin} to ${segment.destination}, ${segment.carrier} ${segment.flightNumber}. Departs ${localStamp(segment.departureUtc, segment.departureTimeZone)}, arrives ${localStamp(segment.arrivalUtc, segment.arrivalTimeZone)}.`,
    }))),
  ])));
}

function passengerList(passengers) {
  return el('ol', { class: 'travellers-list' }, passengers.map((p) => el('li', {
    text: `${p.firstName} ${p.lastName}${PASSENGER_LABELS[p.type] ? ` (${PASSENGER_LABELS[p.type]})` : ''}`,
  })));
}

function sourceNotice(source) {
  if (source?.isFixture) {
    return notice('This is a sample price, not a live fare. It is not a real airline booking, and nothing is sent to an airline.', 'warning');
  }
  return null;
}

function searchAgainLink() {
  return el('p', {}, [link('#/search', 'Search flights again')]);
}

// ---- Choosing a fare -------------------------------------------------------------------------

// Called from a result card. The fare is kept in memory and the passenger page reads it from there.
export function chooseFare(search, offerId) {
  startSelection(search, offerId);
  location.hash = '#/flights/passengers';
}

// ---- Passenger details -------------------------------------------------------------------------

// Passenger types in the order the search counted them. The server checks each type against the traveller's age on
// the travel date, so a wrong type is refused there with a message that names the field.
function typesFor(mix) {
  return [
    ...Array.from({ length: mix.adults }, () => 'adult'),
    ...Array.from({ length: mix.children }, () => 'child'),
    ...Array.from({ length: mix.infants }, () => 'infant'),
  ];
}

function nameField(id, labelText) {
  const input = el('input', { id, type: 'text', autocomplete: 'off', maxlength: '50', required: true, 'aria-required': 'true' });
  const error = el('p', { id: `${id}-error`, class: 'field-error', hidden: true });
  return { input, error, element: el('div', { class: 'field' }, [el('label', { for: id, text: labelText }), input, error]) };
}

export function viewPassengers() {
  const sel = getSelection();
  const page = el('section', { class: 'journey-page' }, [el('h1', { text: 'Traveller details' })]);
  if (!sel) {
    page.append(notice('Your fare selection is not here any more. Search again to choose a fare.', 'warning'), searchAgainLink());
    return page;
  }
  const types = typesFor(sel.search.passengers);
  const today = todayInLagos();
  const rows = types.map((type, index) => {
    const number = index + 1;
    const first = nameField(`p${number}-first`, `Traveller ${number} (${PASSENGER_LABELS[type]}): first name`);
    const last = nameField(`p${number}-last`, `Traveller ${number}: last name`);
    const dob = el('input', { id: `p${number}-dob`, type: 'date', max: today, required: true, 'aria-required': 'true' });
    const dobError = el('p', { id: `p${number}-dob-error`, class: 'field-error', hidden: true });
    const dobField = el('div', { class: 'field' }, [el('label', { for: `p${number}-dob`, text: `Traveller ${number}: date of birth` }), dob, dobError]);
    return { type, first, last, dob, dobError, element: el('fieldset', { class: 'traveller' }, [
      el('legend', { text: `Traveller ${number}` }),
      first.element,
      last.element,
      dobField,
    ]) };
  });

  const summary = el('div', { class: 'error-summary', id: 'passenger-errors', tabindex: '-1', role: 'alert', hidden: true }, [
    el('h2', { text: 'Please check these details' }),
    el('ul', { id: 'passenger-error-list' }),
  ]);

  function check(row) {
    const errors = [];
    const name = (value) => value.trim();
    if (name(row.first.input.value).length < 2) errors.push([row.first, 'Enter the first name, at least 2 letters.']);
    if (name(row.last.input.value).length < 2) errors.push([row.last, 'Enter the last name, at least 2 letters.']);
    const dob = row.dob.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) errors.push([{ error: row.dobError }, 'Enter the date of birth.']);
    else if (dob > today) errors.push([{ error: row.dobError }, 'Date of birth cannot be in the future.']);
    return errors;
  }

  const form = el('form', {
    class: 'passengers',
    novalidate: 'novalidate',
    'aria-label': 'Traveller details',
    onsubmit: (event) => {
      event.preventDefault();
      const problems = [];
      for (const row of rows) {
        for (const field of [row.first, row.last]) field.error.hidden = true;
        row.dobError.hidden = true;
        for (const [target, message] of check(row)) {
          problems.push(message);
          target.error.textContent = message;
          target.error.hidden = false;
        }
      }
      summary.hidden = problems.length === 0;
      summaryList.replaceChildren(...problems.map((message) => el('li', { text: message })));
      if (problems.length > 0) {
        summary.focus();
        return;
      }
      updateSelection({
        passengers: rows.map((row) => ({
          type: row.type,
          firstName: row.first.input.value.trim(),
          lastName: row.last.input.value.trim(),
          dateOfBirth: row.dob.value,
        })),
      });
      location.hash = '#/flights/review';
    },
  }, [
    summary,
    el('p', { class: 'help', text: `${types.length} ${types.length === 1 ? 'traveller' : 'travellers'} on this search. Enter names as you want them shown on the booking. The airline will check them against the travel document.` }),
    ...rows.map((row) => row.element),
    el('div', { class: 'actions' }, [el('button', { type: 'submit', class: 'primary', text: 'Review this fare' })]),
  ]);
  const summaryList = summary.querySelector('#passenger-error-list');

  page.append(
    form,
    el('p', {}, [link(`#/search?${paramsFromInput(sel.search).toString()}`, 'Back to results')]),
  );
  return page;
}

// ---- Quote review and booking creation -----------------------------------------------------------

function signInPrompt() {
  const children = [
    notice('Sign in to hold this price for 15 minutes. Your selection is kept while this page stays open.', 'info'),
    el('p', {}, [link('#/sign-in', 'Sign in'), ' or ', link('#/sign-up', 'create an account'), '.']),
  ];
  if (config.DEVELOPMENT_JOURNEY) {
    children.push(el('button', { type: 'button', class: 'secondary', text: 'Use development sign-in', onclick: onDevSignIn }));
  }
  return el('div', { class: 'card sign-in-prompt' }, children);
}

async function onDevSignIn(event) {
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
}

function refusalNode(error, retry) {
  if (error.code === 'sign_in_required' || error.status === 401) return signInPrompt();
  const nodes = [notice(error.message, error.status === 0 || error.status === 503 ? 'warning' : 'error')];
  if (error.errors) {
    nodes.push(el('ul', {}, Object.values(error.errors).map((message) => el('li', { text: String(message) }))));
    nodes.push(el('p', {}, [link('#/flights/passengers', 'Change traveller details')]));
  }
  const ended = error.status === 409 && ['offer_not_available', 'offer_expired', 'offer_not_bookable', 'hold_expired', 'quote_used'].includes(error.code);
  if (ended) nodes.push(searchAgainLink());
  else if (error.status === 0 || error.status === 503) nodes.push(el('p', {}, [el('button', { type: 'button', class: 'secondary', text: 'Try again', onclick: retry })]));
  return el('div', { class: 'card' }, nodes);
}

function quoteNode(quote, sel, onBook) {
  const held = quote.status === 'held';
  // A sample quote is a price only. It holds no seat and the booking step refuses, so it never claims a hold.
  const sample = quote.isSample === true;
  const lines = quote.breakdown?.lines ?? [];
  return el('div', { class: 'quote' }, [
    sourceNotice(quote.source),
    el('h2', { text: sample ? 'Sample price for this flight' : held ? 'Price held for 15 minutes' : 'This price hold has ended' }),
    sample
      ? notice('Sample price only. No seat is held and nothing is booked.', 'warning')
      : held
        ? notice(`Held until ${localStamp(quote.expiresAtUtc, LAGOS)} (Lagos time). If the hold ends, search again for current prices.`)
        : notice('The price hold has ended. Search again for current prices.', 'warning'),
    itineraryNode(quote.itinerary, sel.search?.tripType),
    el('h2', { text: 'Travellers' }),
    passengerList(sel.passengers),
    el('h2', { text: 'Price breakdown' }),
    el('dl', { class: 'breakdown' }, lines.flatMap((line) => [
      el('dt', { text: line.label }),
      el('dd', { text: line.value }),
    ])),
    el('p', { class: 'total', text: `Total: ${formatMoney({ amountMinor: quote.amountMinor, currency: quote.currency })}` }),
    el('p', { class: 'help', text: 'Taxes and airline charges are not confirmed by the airline yet, so the total does not include them.' }),
    el('h2', { text: 'What happens next' }),
    el('ul', {}, [
      el('li', { text: sample ? 'Nothing is held and nothing is paid. Booking is not available in this build.' : 'Creating a booking keeps this price. Nothing is paid.' }),
      el('li', { text: 'The airline has not confirmed a booking. GO does not take payment and does not issue tickets in this build.' }),
    ]),
    sample
      ? el('button', { type: 'button', class: 'primary', text: 'Confirm booking', onclick: onBook })
      : held ? el('button', { type: 'button', class: 'primary', text: 'Create booking', onclick: onBook }) : searchAgainLink(),
  ]);
}

export function viewReview() {
  const sel = getSelection();
  const page = el('section', { class: 'journey-page' }, [el('h1', { text: 'Review your fare' })]);
  if (!sel) {
    page.append(notice('Your fare selection is not here any more. Search again to choose a fare.', 'warning'), searchAgainLink());
    return page;
  }
  if (!sel.passengers) {
    page.append(notice('Add the traveller details first.', 'info'), el('p', {}, [link('#/flights/passengers', 'Traveller details')]));
    return page;
  }
  if (!config.API_BASE_URL && !config.SAMPLE_INVENTORY) {
    page.append(notice(NOT_CONNECTED, 'warning'), searchAgainLink());
    return page;
  }
  // The sign-in prompt guards a real price hold. Sample mode holds nothing, so it does not ask for sign-in.
  if (config.API_BASE_URL && !accessToken()) {
    page.append(signInPrompt());
    return page;
  }
  const body = el('div', { class: 'review-body' });
  page.append(body);
  if (sel.quote) {
    body.replaceChildren(quoteNodeFor(body, sel));
    return page;
  }
  holdPrice(body);
  return page;
}

function quoteNodeFor(body, sel) {
  return quoteNode(sel.quote, sel, () => createBooking(body));
}

// Creates the quote (the 15-minute hold) once per selection. A retry reuses the same key, so a repeated tap
// returns the same quote instead of holding a second one.
function holdPrice(body) {
  const sel = getSelection();
  body.replaceChildren(notice(config.API_BASE_URL ? 'Holding this price…' : 'Preparing the sample price…', 'info'));
  const key = sel.quoteKey ?? newKey('quote');
  updateSelection({ quoteKey: key });
  api.createQuote({ search: sel.search, offerId: sel.offerId, idempotencyKey: key })
    .then(({ quote }) => {
      if (!body.isConnected) return;
      updateSelection({ quote });
      body.replaceChildren(quoteNodeFor(body, getSelection()));
    })
    .catch((error) => {
      if (!body.isConnected) return;
      if (error instanceof ApiError && error.status === 409) updateSelection({ quoteKey: null });
      body.replaceChildren(refusalNode(toApiError(error), () => holdPrice(body)));
    });
}

function toApiError(error) {
  return error instanceof ApiError ? error : new ApiError(0, 'network', 'We could not reach GO. Check your connection and try again.');
}

function createBooking(body) {
  const sel = getSelection();
  if (!sel?.quote) return;
  const key = sel.bookingKey ?? newKey('booking');
  updateSelection({ bookingKey: key });
  body.replaceChildren(notice('Creating your booking…', 'info'));
  api.createBooking({ quoteId: sel.quote.id, passengers: sel.passengers, idempotencyKey: key })
    .then(({ booking }) => {
      clearSelection();
      setFlash('Your booking was created. The price is held, but nothing is paid and the airline has not confirmed it yet.');
      location.hash = `#/trip?id=${encodeURIComponent(booking.id)}`;
    })
    .catch((error) => {
      if (!body.isConnected) return;
      const apiError = toApiError(error);
      if (apiError.code === 'hold_expired' || apiError.code === 'quote_used' || apiError.code === 'idempotency_conflict') {
        updateSelection({ quote: null, quoteKey: null, bookingKey: null });
      }
      // A refusal that is not a network problem needs a new key on the next attempt.
      if (apiError.status !== 0 && apiError.status !== 503) updateSelection({ bookingKey: null });
      body.replaceChildren(refusalNode(apiError, () => createBooking(body)));
    });
}

// ---- Trips -------------------------------------------------------------------------------------

const STATUS_HEADINGS = {
  quoted: 'Price held',
  expired: 'Price hold ended',
  cancelled: 'Price hold cancelled',
};

function statusHeading(status) {
  return STATUS_HEADINGS[status] ?? 'Status not available in this build';
}

function routeSummary(itinerary) {
  const first = itinerary?.[0]?.[0];
  const journeyLast = itinerary?.at(-1);
  const last = journeyLast?.at(-1);
  if (!first || !last) return 'Flight booking';
  return `${first.origin} to ${last.destination}`;
}

function tripCard(trip) {
  if (trip.productType === 'hotel') return hotelTripCard(trip);
  if (trip.productType === 'car_rental') return carTripCard(trip);
  return el('li', { class: 'card trip-card' }, [
    el('h2', {}, [link(`#/trip?id=${encodeURIComponent(trip.id)}`, routeSummary(trip.itinerary))]),
    el('p', { text: statusHeading(trip.status) }),
    el('p', { class: 'help', text: `${trip.passengerCount} ${trip.passengerCount === 1 ? 'traveller' : 'travellers'}` }),
  ]);
}

export function viewTrips() {
  const page = el('section', { class: 'journey-page' }, [el('h1', { text: 'Your trips' })]);
  const flash = takeFlash();
  if (flash) page.append(notice(flash, 'info'));
  if (!config.API_BASE_URL) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  const body = el('div', { class: 'trips-body' }, [notice('Loading your trips…', 'info')]);
  page.append(body);
  const load = () => {
    body.replaceChildren(notice('Loading your trips…', 'info'));
    api.listTrips()
      .then(({ trips }) => {
        if (!body.isConnected) return;
        if (trips.length === 0) {
          body.replaceChildren(
            notice('You have no bookings yet.'),
            el('p', {}, [link('#/search', 'Search flights'), ' · ', link('#/hotels', 'Find a hotel')]),
          );
          return;
        }
        body.replaceChildren(el('ul', { class: 'trips', 'aria-label': 'Your bookings' }, trips.map(tripCard)));
      })
      .catch((error) => {
        if (!body.isConnected) return;
        body.replaceChildren(refusalNode(toApiError(error), load));
      });
  };
  load();
  return page;
}

export function viewTrip(params = {}) {
  const id = params.id ?? '';
  const page = el('section', { class: 'journey-page' });
  const flash = takeFlash();
  if (flash) page.append(notice(flash, 'info'));
  if (!UUID.test(id)) {
    page.append(el('h1', { text: 'Booking not found' }), notice('We could not find that booking. Check the link, or view your trips.', 'warning'), el('p', {}, [link('#/trips', 'Your trips')]));
    return page;
  }
  if (!config.API_BASE_URL) {
    page.append(notice(NOT_CONNECTED, 'warning'));
    return page;
  }
  const body = el('div', { class: 'trip-body' }, [notice('Loading this booking…', 'info')]);
  page.append(body);
  const load = () => {
    body.replaceChildren(notice('Loading this booking…', 'info'));
    api.getTrip(id)
      .then(({ trip }) => {
        if (!body.isConnected) return;
        body.replaceChildren(tripNode(trip));
      })
      .catch((error) => {
        if (!body.isConnected) return;
        const apiError = toApiError(error);
        if (apiError.status === 404) {
          body.replaceChildren(el('h1', { text: 'Booking not found' }), notice('We could not find that booking. Check the link, or view your trips.', 'warning'), el('p', {}, [link('#/trips', 'Your trips')]));
          return;
        }
        body.replaceChildren(refusalNode(apiError, load));
      });
  };
  load();
  return page;
}

function factRow(label, value) {
  return [el('dt', { text: label }), el('dd', { text: value })];
}

// Cancelling is offered only while the booking is still a held, unpaid quote. It takes two steps, so a tap
// cannot cancel by accident.
function cancelControl(trip, onCancelled) {
  const confirm = el('button', { type: 'button', class: 'secondary', text: 'Cancel this price hold' });
  const holder = el('div', { class: 'cancel-control' }, [
    el('p', { class: 'help', text: 'Cancelling releases this price. Nothing has been paid, so nothing is refunded.' }),
    confirm,
  ]);
  confirm.addEventListener('click', () => {
    holder.replaceChildren(
      notice('Are you sure? You will need to search again to book this flight.', 'warning'),
      el('button', {
        type: 'button',
        class: 'primary',
        text: 'Confirm cancellation',
        onclick: async (event) => {
          event.currentTarget.disabled = true;
          try {
            const { trip: updated } = await api.cancelBooking({ bookingId: trip.id });
            onCancelled(updated);
          } catch (error) {
            const apiError = toApiError(error);
            // A refused cancel shows why. A network failure offers a retry that re-opens the control.
            holder.replaceChildren(refusalNode(apiError, () => holder.replaceWith(cancelControl(trip, onCancelled))));
          }
        },
      }),
    );
  });
  return holder;
}

function tripNode(trip) {
  if (trip.productType === 'hotel') return hotelTripNode(trip);
  if (trip.productType === 'car_rental') return carTripNode(trip);
  const lapsed = trip.status === 'expired';
  const cancellable = trip.status === 'quoted';
  return el('div', { class: 'trip' }, [
    el('h1', { text: statusHeading(trip.status) }),
    notice(trip.statusReason, lapsed ? 'warning' : 'info'),
    sourceNotice({ isFixture: trip.isFixture }),
    el('dl', { class: 'facts' }, [
      ...factRow('Airline confirmation', CONFIRMATION_TEXT[trip.airlineConfirmation] ?? 'Not available'),
      ...factRow('Payment', PAYMENT_TEXT[trip.payment] ?? 'Not available'),
      ...factRow('Tickets', TICKET_TEXT[trip.tickets] ?? 'Not available'),
      ...(trip.holdExpiresAtUtc && trip.status === 'quoted'
        ? factRow('Price held until', `${localStamp(trip.holdExpiresAtUtc, LAGOS)} (Lagos time)`)
        : []),
      ...factRow('Total', formatMoney({ amountMinor: trip.amountMinor, currency: trip.currency })),
    ]),
    el('h2', { text: 'Itinerary' }),
    itineraryNode(trip.itinerary),
    el('h2', { text: 'Travellers' }),
    passengerList(trip.passengers ?? []),
    el('h2', { text: 'What this means' }),
    el('ul', {}, (trip.notes ?? []).map((line) => el('li', { text: line }))),
    cancellable ? cancelControl(trip, (updated) => {
      const body = document.querySelector('.trip-body');
      if (!body) return;
      body.replaceChildren(notice('Your price hold was cancelled. Nothing was paid or booked with the airline.', 'info'), tripNode(updated));
    }) : null,
    el('p', {}, [link('#/trips', 'Your trips'), ' · ', link('#/search', 'Search flights')]),
  ].filter(Boolean));
}
