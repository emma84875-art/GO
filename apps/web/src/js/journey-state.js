// In-memory state for the flight journey: the fare the person chose, their passenger details, the held quote and
// the development sign-in. Nothing is written to browser storage. A reload starts the journey again, which is
// deliberate: a held price must not be restored from storage that this page does not control.

let selection = null;
let hotelSelection = null;
let carSelection = null; // the car rental selection: vehicle, drivers (in memory only, never stored), quote and keys
let devSession = null; // { accessToken, expiresAtUtc } from the API, only in a development build
let flash = null;
let tokenSource = () => null;
let rerender = () => {};

export function setTokenSource(fn) {
  tokenSource = fn;
}

export function setRerender(fn) {
  rerender = fn;
}

export function requestRender() {
  rerender();
}

export function setDevSession(session) {
  devSession = session;
}

export function hasDevSession() {
  return accessToken() !== null && devSession !== null;
}

// The bearer token for the API. The development session is used only while it has not expired.
export function accessToken() {
  if (devSession && Date.parse(devSession.expiresAtUtc) > Date.now()) return devSession.accessToken;
  return tokenSource() ?? null;
}

export function getSelection() {
  return selection;
}

export function startSelection(search, offerId) {
  selection = { search, offerId, passengers: null, quote: null, quoteKey: null, bookingKey: null };
}

export function updateSelection(changes) {
  if (selection) selection = { ...selection, ...changes };
  return selection;
}

export function clearSelection() {
  selection = null;
}

// A one-line message carried to the next page (for example, after a booking is created).
export function setFlash(text) {
  flash = text;
}

export function takeFlash() {
  const text = flash;
  flash = null;
  return text;
}

// The hotel selection: the stay, the room chosen, the lead guest and the held quote. Kept in memory only.
export function startHotelSelection(value) {
  hotelSelection = { quote: null, quoteKey: null, bookingKey: null, guest: null, ...value };
}

export function getHotelSelection() {
  return hotelSelection;
}

export function updateHotelSelection(changes) {
  if (hotelSelection) hotelSelection = { ...hotelSelection, ...changes };
  return hotelSelection;
}

export function clearHotelSelection() {
  hotelSelection = null;
}

// The car rental selection: the search, the vehicle, the drivers and the held quote. Driver details live here only, in
// memory. They are never written to browser storage, a URL or a log.
export function startCarSelection(value) {
  carSelection = { quote: null, quoteKey: null, bookingKey: null, drivers: null, ...value };
}

export function getCarSelection() {
  return carSelection;
}

export function updateCarSelection(changes) {
  if (carSelection) carSelection = { ...carSelection, ...changes };
  return carSelection;
}

export function clearCarSelection() {
  carSelection = null;
}
