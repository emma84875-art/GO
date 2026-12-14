// Car rental routes for the GO API: locations, search, vehicle terms, quotes (15-minute vehicle holds), bookings, trips and
// cancellation. Every price and every policy decision comes from the database catalogue; the API checks the customer's
// input against that policy first, and the database checks it again. Driver details are sealed here, bound to the booking
// and the driver's position, before they reach the database. Nothing here calls a rental provider.
//
// Routes (all bodies JSON):
//   GET  /api/car-rentals/locations           public. 200 { providers, locations, models, policies }, 503 when not connected here.
//   GET  /api/car-rentals/search?location&returnLocation&pickupDate&pickupTime&returnDate&returnTime&category&transmission&minSeats&maxTotal&availableOnly&sort
//        public. 200 { results }, 422 invalid, 503 when not connected here.
//   GET  /api/car-rentals/vehicle?model&(search fields)   public. 200 { vehicle, terms }, 404 when not offered for these dates.
//   POST /api/car-rentals/quotes              bearer + Idempotency-Key. Body: search fields, model, fullCover, drivers[].
//   GET  /api/car-rentals/quote?id=           bearer. The customer's quote, or 404.
//   POST /api/car-rentals/bookings            bearer + Idempotency-Key. Body: { quoteId, drivers[] }. The drivers must match the quote.
//   POST /api/car-rentals/bookings/cancel     bearer. Body: { bookingId }. Cancels an unpaid, held vehicle only.

import { randomUUID } from 'node:crypto';

import type { Route, RouteContext, RouteResult } from '../../../packages/http/src/server.ts';
import {
  CAR_SORTS,
  TRANSMISSIONS,
  VEHICLE_CLASSES,
  buildCarResults,
  driverFacts,
  driversErrors,
  filterCarResults,
  instantOf,
  localDateTime,
  parseCarSearch,
  priceRental,
  rentalHours,
  sortCarResults,
  type CarCatalogue,
  type CarSort,
  type CarVehicleResult,
  type DriverInput,
  type RentalPolicy,
  type VehicleClass,
} from '../../../packages/car-rentals/src/index.ts';
import { validateOfferSnapshot } from '../../../packages/products/src/offer-snapshot.ts';
import type { PassengerVault } from '../../../packages/app/src/passenger-vault.ts';
import type { CarCatalogueRow, CarQuoteRow, CarRentalStore, CarTripRow, SealedDriverRow } from './car-rental-store.ts';
import { refusalResponse } from './http-refusals.ts';
import { todayInLagos } from './business-date.ts';

export const CAR_LOCATIONS_PATH = '/api/car-rentals/locations';
export const CAR_SEARCH_PATH = '/api/car-rentals/search';
export const CAR_VEHICLE_PATH = '/api/car-rentals/vehicle';
export const CAR_QUOTES_PATH = '/api/car-rentals/quotes';
export const CAR_QUOTE_PATH = '/api/car-rentals/quote';
export const CAR_BOOKINGS_PATH = '/api/car-rentals/bookings';
export const CAR_CANCEL_PATH = '/api/car-rentals/bookings/cancel';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOLD_MINUTES = 15;
// Both fixture currencies use two minor digits (currency_codes.exponent = 2 for NGN and GBP).
const MINOR_PER_MAJOR = 100;

export const CAR_SOURCE = { label: 'Development fixture', isFixture: true as const, mode: 'fixture' as const };
const NOT_CONNECTED = { status: 'unavailable', reason: 'not_configured', message: 'Car rentals are not connected in this environment. GO does not show vehicles it cannot hold.' };

export interface CarRentalDeps {
  readonly store: CarRentalStore;
  readonly vault: PassengerVault;
  readonly now: () => Date;
  // True only in development with CAR_RENTAL_CATALOGUE=fixture. Otherwise every car rental route answers not-connected.
  readonly catalogueOn: boolean;
  readonly authenticate: (ctx: RouteContext) => Promise<{ userId: string } | RouteResult>;
  readonly idempotencyKeyOf: (ctx: RouteContext) => string | null;
  readonly requestHash: (body: unknown) => string;
}

type Body = Record<string, unknown>;
const json = (status: number, body: unknown): RouteResult => ({ status, body });
const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value);
const notFound = (): RouteResult => json(404, { status: 'not_found', message: 'We could not find that.' });
const keyRequired = (): RouteResult => json(400, {
  status: 'bad_request',
  error: 'idempotency_key_required',
  message: 'Send an Idempotency-Key header of 8 to 128 letters, digits, dots, dashes, colons or underscores.',
});

// The catalogue as the API uses it: the database's answer, typed for the search and pricing code.
function asCatalogue(raw: CarCatalogueRow): CarCatalogue & { providers: unknown[] } {
  return {
    providers: raw.providers,
    locations: raw.locations as CarCatalogue['locations'],
    models: raw.models as CarCatalogue['models'],
    fleet: raw.fleet,
    policies: raw.policies as CarCatalogue['policies'],
  };
}

function searchFields(query: URLSearchParams): Record<string, unknown> {
  return {
    location: query.get('location') ?? '',
    returnLocation: query.get('returnLocation') ?? '',
    pickupDate: query.get('pickupDate') ?? '',
    pickupTime: query.get('pickupTime') ?? '',
    returnDate: query.get('returnDate') ?? '',
    returnTime: query.get('returnTime') ?? '',
  };
}

function stringFields(body: Body, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = typeof body[key] === 'string' ? body[key] : '';
  return out;
}

const SEARCH_KEYS = ['location', 'returnLocation', 'pickupDate', 'pickupTime', 'returnDate', 'returnTime'] as const;

// Driver details as the customer typed them. Values are used for validation and sealing only; no error message echoes them.
function driverInputs(list: unknown): { ok: true; drivers: DriverInput[] } | { ok: false; errors: Record<string, string> } {
  if (!Array.isArray(list) || list.length < 1 || list.length > 4) return { ok: false, errors: { drivers: 'Add the lead renter and up to three additional drivers.' } };
  const drivers: DriverInput[] = [];
  for (const item of list) {
    if (!isObject(item)) return { ok: false, errors: { drivers: 'Enter the details for each driver.' } };
    const str = (key: string) => (typeof item[key] === 'string' ? (item[key] as string) : '');
    const role = item.role === 'additional' ? 'additional' : 'lead';
    drivers.push({
      role,
      firstName: str('firstName'),
      lastName: str('lastName'),
      dateOfBirth: str('dateOfBirth'),
      licenceNumber: str('licenceNumber'),
      licenceCountry: str('licenceCountry'),
      licenceIssuedOn: str('licenceIssuedOn'),
      licenceExpiresOn: str('licenceExpiresOn'),
    });
  }
  if (drivers[0].role !== 'lead') return { ok: false, errors: { drivers: 'The lead renter must be the first driver.' } };
  return { ok: true, drivers };
}

function policyFor(catalogue: CarCatalogue, providerId: string, vehicleClass: VehicleClass): RentalPolicy | null {
  return catalogue.policies.find((policy) => policy.providerId === providerId && policy.vehicleClass === vehicleClass) ?? null;
}

// Options from the query string. Each value is checked; a bad one is reported, never silently dropped.
function filtersFromQuery(query: URLSearchParams): { ok: true; filters: Parameters<typeof filterCarResults>[1]; sort: CarSort } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const filters: Parameters<typeof filterCarResults>[1] = {};
  const category = query.get('category') ?? '';
  if (category !== '') {
    if ((VEHICLE_CLASSES as readonly string[]).includes(category)) filters.category = category as VehicleClass;
    else errors.category = 'Choose a vehicle category.';
  }
  const transmission = query.get('transmission') ?? 'any';
  if (!(TRANSMISSIONS as readonly string[]).includes(transmission)) errors.transmission = 'Choose a transmission.';
  else if (transmission !== 'any') filters.transmission = transmission as 'manual' | 'automatic';
  const seats = query.get('minSeats');
  if (seats !== null && seats !== '') {
    if (/^[1-9]$/.test(seats)) filters.minSeats = Number(seats);
    else errors.minSeats = 'Choose a number of seats from 1 to 9.';
  }
  const maxTotal = query.get('maxTotal');
  if (maxTotal !== null && maxTotal !== '') {
    if (/^\d{1,9}$/.test(maxTotal)) filters.maxTotalMinor = Number(maxTotal) * MINOR_PER_MAJOR;
    else errors.maxTotal = 'Enter a whole amount in the pickup currency.';
  }
  if (query.get('availableOnly') === '1') filters.availableOnly = true;
  const sort = query.get('sort') ?? 'price';
  if (!(CAR_SORTS as readonly string[]).includes(sort)) errors.sort = 'Choose a sort order.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, filters, sort: sort as CarSort };
}

// The branch-local time of an instant, in the branch's own IANA zone. The API sends this, so the browser never converts
// a time and never depends on the viewer's own zone.
function branchLocal(instantIso: string, timeZone: string): { date: string; time: string; timeZone: string } | null {
  const local = localDateTime(instantIso, timeZone);
  return local === null ? null : { ...local, timeZone };
}

export function carQuoteView(row: CarQuoteRow, nowIso: string, names: { pickup: string; returnLocation: string; model: string }): Record<string, unknown> {
  const expired = row.status === 'expired' || (row.status === 'held' && Date.parse(row.expiresAtUtc) <= Date.parse(nowIso));
  return {
    id: row.quoteId,
    productType: 'car_rental',
    status: expired && row.status !== 'booked' ? 'expired' : row.status,
    expiresAtUtc: row.expiresAtUtc,
    currency: row.currency,
    amountMinor: row.amountMinor,
    breakdown: row.breakdown,
    rental: {
      ...row.rental,
      pickupLocation: names.pickup,
      returnLocation: names.returnLocation,
      modelName: names.model,
      pickupLocal: branchLocal(row.rental.pickupAtUtc, row.rental.pickupTimeZone),
      returnLocal: branchLocal(row.rental.returnAtUtc, row.rental.returnTimeZone),
    },
    holdEndsLocal: branchLocal(row.expiresAtUtc, row.rental.pickupTimeZone),
    source: CAR_SOURCE,
    bookingId: row.bookingId,
    notes: ['This vehicle is held, not confirmed by a rental provider.', 'No payment has been taken.'],
  };
}

// A car rental trip. The lead renter's name is opened only for the owner's single-trip view, never in the list.
export function carTripView(row: CarTripRow, nowIso: string, vault: PassengerVault | null): Record<string, unknown> {
  const lapsed = row.status === 'quoted' && row.holdExpiresAtUtc !== null && Date.parse(row.holdExpiresAtUtc) <= Date.parse(nowIso);
  const view: Record<string, unknown> = {
    id: row.id,
    productType: 'car_rental',
    status: lapsed ? 'expired' : row.status,
    statusReason: lapsed ? 'The vehicle hold ended before payment. Search again for current vehicles.' : row.statusReason,
    quotedAtUtc: row.quotedAtUtc,
    holdExpiresAtUtc: row.holdExpiresAtUtc,
    holdEndsLocal: row.holdExpiresAtUtc === null ? null : branchLocal(row.holdExpiresAtUtc, row.rental.pickupTimeZone),
    currency: row.currency,
    amountMinor: row.amountMinor,
    createdAtUtc: row.createdAtUtc,
    rental: {
      ...row.rental,
      pickupLocal: branchLocal(row.rental.pickupAtUtc, row.rental.pickupTimeZone),
      returnLocal: branchLocal(row.rental.returnAtUtc, row.rental.returnTimeZone),
    },
    breakdown: row.breakdown,
    driverCount: row.driverCount,
    isFixture: true,
    // Only the facts GO holds. The provider has not confirmed the vehicle, no payment exists and nothing was sent to a provider.
    providerConfirmation: 'not_confirmed',
    payment: 'not_taken',
    notes: ['This vehicle is not confirmed by the rental provider yet.', 'No payment has been taken.'],
  };
  if (vault !== null && row.leadDriver !== null) {
    view.leadDriver = vault.openCarDriverName(row.id, 1, row.leadDriver);
  }
  return view;
}

export function carRentalRoutes(deps: CarRentalDeps): Route[] {
  const { store, vault, now } = deps;
  const today = (): string => todayInLagos(now());

  const locations = async (): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    const catalogue = asCatalogue(await store.catalogue());
    return json(200, {
      status: 'ok',
      source: CAR_SOURCE,
      providers: catalogue.providers,
      locations: catalogue.locations,
      models: catalogue.models.map((model) => ({ ...model, prices: undefined })),
      policies: catalogue.policies,
    });
  };

  const search = async (ctx: RouteContext): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    const catalogue = asCatalogue(await store.catalogue());
    const raw = searchFields(ctx.query);
    const pickup = catalogue.locations.find((item) => item.id === raw.location);
    if (pickup === undefined) return json(422, { status: 'invalid', errors: { location: 'Choose a pickup location.' } });
    const policies = catalogue.policies.filter((policy) => policy.providerId === pickup.providerId);
    const parsed = parseCarSearch(raw, today(), policies);
    if (!parsed.ok) return json(422, { status: 'invalid', errors: parsed.errors });
    const options = filtersFromQuery(ctx.query);
    if (!options.ok) return json(422, { status: 'invalid', errors: options.errors });

    const availability = await store.availability(parsed.input.location, parsed.input.pickupDate, parsed.input.pickupTime, parsed.input.returnDate, parsed.input.returnTime);
    const all = buildCarResults(parsed.input, catalogue, availability, policies);
    const results = sortCarResults(filterCarResults(all, options.filters), options.sort);
    return json(200, {
      status: 'ok',
      source: CAR_SOURCE,
      search: parsed.input,
      results,
      notOffered: availability.length - all.length,
    });
  };

  const vehicle = async (ctx: RouteContext): Promise<RouteResult> => {
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);
    const catalogue = asCatalogue(await store.catalogue());
    const raw = searchFields(ctx.query);
    const pickup = catalogue.locations.find((item) => item.id === raw.location);
    if (pickup === undefined) return json(422, { status: 'invalid', errors: { location: 'Choose a pickup location.' } });
    const policies = catalogue.policies.filter((policy) => policy.providerId === pickup.providerId);
    const parsed = parseCarSearch(raw, today(), policies);
    if (!parsed.ok) return json(422, { status: 'invalid', errors: parsed.errors });
    const availability = await store.availability(parsed.input.location, parsed.input.pickupDate, parsed.input.pickupTime, parsed.input.returnDate, parsed.input.returnTime);
    const results = buildCarResults(parsed.input, catalogue, availability, policies);
    const found: CarVehicleResult | undefined = results.find((item) => item.modelId === ctx.query.get('model'));
    if (found === undefined) return notFound();
    const policy = policyFor(catalogue, pickup.providerId, found.category);
    if (policy === null) return notFound();
    const perDay = {
      fullCover: pickup.fullCoverPerDayMinor,
      youngDriver: pickup.youngDriverPerDayMinor,
    };
    const days = found.basePrice.billableDays;
    return json(200, {
      status: 'ok',
      source: CAR_SOURCE,
      search: parsed.input,
      vehicle: found,
      terms: {
        mileagePolicy: found.mileagePolicy,
        fuelPolicy: found.fuelPolicy,
        deposit: { amountMinor: found.deposit.amountMinor, currency: found.currency, note: 'Held on the card at pickup. Not taken by GO.' },
        excess: { amountMinor: found.excess.amountMinor, currency: found.currency, note: 'The most the renter pays for damage before full cover applies.' },
        insurance: {
          basic: 'Basic cover is included in the daily rate.',
          fullCover: { perDayMinor: perDay.fullCover, totalMinor: perDay.fullCover * days, currency: found.currency },
        },
        drivers: {
          minimumAge: policy.minDriverAge,
          youngDriver: policy.youngDriverMaxAge === null ? null : {
            fromAge: policy.minDriverAge,
            toAge: policy.youngDriverMaxAge,
            perDayMinor: perDay.youngDriver,
            currency: found.currency,
          },
          minimumLicenceMonths: policy.minLicenceMonths,
          licenceCountries: policy.licenceCountries,
          maxDrivers: 1 + policy.maxAdditionalDrivers,
        },
        rentalRules: {
          maxRentalDays: policy.maxRentalDays,
          branchHours: `${policy.branchOpen} to ${policy.branchClose}, half-hour times`,
          oneWayWithinCountryOnly: true,
        },
        cancellation: 'You can cancel while the vehicle is held and unpaid. Nothing is paid, so nothing is owed.',
      },
    });
  };

  const createQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const key = deps.idempotencyKeyOf(ctx);
    if (key === null || !IDEMPOTENCY_KEY.test(key)) return keyRequired();
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);

    const body = ctx.body;
    if (!isObject(body)) return json(422, { status: 'invalid', errors: { vehicle: 'Choose a vehicle to continue.' } });
    const catalogue = asCatalogue(await store.catalogue());
    const raw = stringFields(body, SEARCH_KEYS);
    const pickup = catalogue.locations.find((item) => item.id === raw.location);
    if (pickup === undefined) return json(422, { status: 'invalid', errors: { location: 'Choose a pickup location.' } });
    const policies = catalogue.policies.filter((policy) => policy.providerId === pickup.providerId);
    const parsed = parseCarSearch(raw, today(), policies);
    if (!parsed.ok) return json(422, { status: 'invalid', errors: parsed.errors });

    const model = catalogue.models.find((item) => item.id === body.model);
    if (model === undefined) return json(422, { status: 'invalid', errors: { model: 'Choose a vehicle.' } });
    const policy = policyFor(catalogue, pickup.providerId, model.category);
    if (policy === null) return json(422, { status: 'invalid', errors: { model: 'Choose a vehicle.' } });
    if (!catalogue.fleet.some((unit) => unit.locationId === pickup.id && unit.modelId === model.id)) {
      return json(422, { status: 'invalid', errors: { model: 'This vehicle is not offered at this branch.' } });
    }

    const inputs = driverInputs(body.drivers);
    if (!inputs.ok) return json(422, { status: 'invalid', errors: inputs.errors });
    const dates = { pickupDate: parsed.input.pickupDate, returnDate: parsed.input.returnDate, today: today() };
    const errors = driversErrors(inputs.drivers, dates, policy);
    if (Object.keys(errors).length > 0) return json(422, { status: 'invalid', errors });
    const facts = inputs.drivers.map((driver) => driverFacts(driver, dates, policy));
    if (facts.some((fact) => fact === null)) return json(422, { status: 'invalid', errors: { drivers: 'Check the driver dates.' } });
    const driverFactList = facts as NonNullable<(typeof facts)[number]>[];

    const fullCover = body.fullCover === true;
    const oneWay = parsed.input.location !== parsed.input.returnLocation;
    const modelPrice = model.prices.find((item) => item.currency === pickup.currency);
    const hours = rentalHours(parsed.input.pickupDate, parsed.input.pickupTime, parsed.input.returnDate, parsed.input.returnTime, policy);
    if (modelPrice === undefined || hours === null) return json(422, { status: 'invalid', errors: { model: 'This vehicle cannot be priced for these dates.' } });
    const price = priceRental({
      currency: pickup.currency,
      dailyRateMinor: modelPrice.dailyRateMinor,
      fullCoverPerDayMinor: pickup.fullCoverPerDayMinor,
      youngDriverPerDayMinor: pickup.youngDriverPerDayMinor,
      oneWayFeeMinor: pickup.oneWayFeeMinor,
      hours,
      includeFullCover: fullCover,
      youngDriverCount: driverFactList.filter((fact) => fact.youngDriver).length,
      oneWay,
    });

    const nowDate = now();
    const pickupAtUtc = instantOf(parsed.input.pickupDate, parsed.input.pickupTime, pickup.timeZone);
    const returnAtUtc = instantOf(parsed.input.returnDate, parsed.input.returnTime, catalogue.locations.find((item) => item.id === parsed.input.returnLocation)?.timeZone ?? pickup.timeZone);
    if (pickupAtUtc === null || returnAtUtc === null) return json(422, { status: 'invalid', errors: { pickupTime: 'Check the rental times.' } });
    const issues = validateOfferSnapshot({
      productType: 'car_rental',
      currency: price.currency,
      amountMinor: price.totalMinor,
      validUntilUtc: new Date(nowDate.getTime() + HOLD_MINUTES * 60_000).toISOString(),
      isFixture: true,
      product: {
        offerId: `${model.id}:${pickup.id}:${parsed.input.pickupDate}`,
        locationId: pickup.id,
        returnLocationId: parsed.input.returnLocation,
        modelId: model.id,
        vehicleClass: model.category,
        pickupAtUtc,
        returnAtUtc,
        billableDays: price.billableDays,
        includeFullCover: fullCover,
        oneWay,
        youngDriverCount: driverFactList.filter((fact) => fact.youngDriver).length,
        lines: price.lines,
        totalMinor: price.totalMinor,
      },
    });
    if (issues.length > 0) {
      return json(409, { status: 'offer_not_bookable', message: 'This vehicle cannot be held. Search again for current vehicles.', codes: issues.map((i) => i.code) });
    }

    let created;
    try {
      created = await store.createQuote({
        user: auth.userId,
        idempotencyKey: key,
        // Keyed on the request without personal details: the facts, never the names, numbers or dates of birth.
        requestHash: deps.requestHash({ ...raw, model: model.id, fullCover, facts: driverFactList }),
        offerRef: `${model.id}:${pickup.id}`,
        offerSnapshot: { source: { name: 'GO development fixtures', mode: 'fixture' }, offer: { model: model.id, location: pickup.id } },
        location: pickup.id,
        returnLocation: parsed.input.returnLocation,
        model: model.id,
        pickupDate: parsed.input.pickupDate,
        pickupTime: parsed.input.pickupTime,
        returnDate: parsed.input.returnDate,
        returnTime: parsed.input.returnTime,
        fullCover,
        drivers: driverFactList,
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.quote(auth.userId, created.quoteId);
    if (row === null) return notFound();
    if (row.amountMinor !== price.totalMinor) {
      // The database prices from its own rates. A difference means the two price tables have drifted: refuse to report it.
      return json(500, { error: 'internal_error' });
    }
    const names = {
      pickup: pickup.name,
      returnLocation: catalogue.locations.find((item) => item.id === parsed.input.returnLocation)?.name ?? '',
      model: model.name,
    };
    return json(created.replayed ? 200 : 201, {
      status: created.replayed ? 'replayed' : 'held',
      quote: carQuoteView(row, now().toISOString(), names),
    });
  };

  const getQuote = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const id = ctx.query.get('id') ?? '';
    if (!UUID.test(id)) return notFound();
    const row = await store.quote(auth.userId, id);
    if (row === null) return notFound();
    const catalogue = asCatalogue(await store.catalogue());
    const names = {
      pickup: catalogue.locations.find((item) => item.id === row.rental.locationId)?.name ?? '',
      returnLocation: catalogue.locations.find((item) => item.id === row.rental.returnLocationId)?.name ?? '',
      model: catalogue.models.find((item) => item.id === row.rental.modelId)?.name ?? '',
    };
    return json(200, { status: 'ok', quote: carQuoteView(row, now().toISOString(), names) });
  };

  const createBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const key = deps.idempotencyKeyOf(ctx);
    if (key === null || !IDEMPOTENCY_KEY.test(key)) return keyRequired();
    if (!deps.catalogueOn) return json(503, NOT_CONNECTED);

    const body = ctx.body;
    if (!isObject(body) || typeof body.quoteId !== 'string' || !UUID.test(body.quoteId)) {
      return json(422, { status: 'invalid', errors: { quoteId: 'Choose a vehicle to continue.' } });
    }
    const quote = await store.quote(auth.userId, body.quoteId);
    if (quote === null) return notFound();

    // The quote's own branch times and policy decide the driver checks, so the drivers are judged against what was held.
    const catalogue = asCatalogue(await store.catalogue());
    const pickup = catalogue.locations.find((item) => item.id === quote.rental.locationId);
    const returnLocation = catalogue.locations.find((item) => item.id === quote.rental.returnLocationId);
    if (pickup === undefined || returnLocation === undefined) return notFound();
    const pickupLocal = localDateTime(quote.rental.pickupAtUtc, pickup.timeZone);
    const returnLocal = localDateTime(quote.rental.returnAtUtc, returnLocation.timeZone);
    if (pickupLocal === null || returnLocal === null) return notFound();
    const policy = policyFor(catalogue, pickup.providerId, quote.rental.vehicleClass as VehicleClass);
    if (policy === null) return notFound();

    const inputs = driverInputs(body.drivers);
    if (!inputs.ok) return json(422, { status: 'invalid', errors: inputs.errors });
    const dates = { pickupDate: pickupLocal.date, returnDate: returnLocal.date, today: today() };
    const errors = driversErrors(inputs.drivers, dates, policy);
    if (Object.keys(errors).length > 0) return json(422, { status: 'invalid', errors });
    const facts = inputs.drivers.map((driver) => driverFacts(driver, dates, policy));
    if (facts.some((fact) => fact === null)) return json(422, { status: 'invalid', errors: { drivers: 'Check the driver dates.' } });

    // Sealed to this booking and each driver's position. The random booking id is used only if this is a new booking.
    const bookingId = randomUUID();
    let drivers: SealedDriverRow[];
    try {
      drivers = inputs.drivers.map((driver, index) => {
        const fact = facts[index] as NonNullable<(typeof facts)[number]>;
        return {
          position: index + 1,
          role: fact.role,
          facts: {
            ageAtPickup: fact.ageAtPickup,
            licenceMonthsAtPickup: fact.licenceMonthsAtPickup,
            licenceCountry: fact.licenceCountry,
            licenceValidOnReturn: fact.licenceValidOnReturn,
          },
          sealed: vault.sealCarDriver(bookingId, index + 1, {
            firstName: driver.firstName,
            lastName: driver.lastName,
            dateOfBirth: driver.dateOfBirth,
            licenceNumber: driver.licenceNumber,
            licenceIssuedOn: driver.licenceIssuedOn,
            licenceExpiresOn: driver.licenceExpiresOn,
          }),
        };
      });
    } catch {
      return json(422, { status: 'invalid', errors: { drivers: 'Check the driver details and try again.' } });
    }

    let created;
    try {
      created = await store.createBooking({
        user: auth.userId,
        idempotencyKey: key,
        requestHash: deps.requestHash({ quoteId: body.quoteId, facts: drivers.map((driver) => ({ position: driver.position, ...driver.facts })) }),
        bookingId,
        quoteId: body.quoteId,
        drivers,
      });
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.trip(auth.userId, created.bookingId);
    if (row === null) return notFound();
    return json(created.replayed ? 200 : 201, {
      status: created.replayed ? 'replayed' : 'created',
      booking: carTripView(row, now().toISOString(), vault),
    });
  };

  const cancelBooking = async (ctx: RouteContext): Promise<RouteResult> => {
    const auth = await deps.authenticate(ctx);
    if ('status' in auth) return auth;
    const body = ctx.body;
    if (!isObject(body) || typeof body.bookingId !== 'string' || !UUID.test(body.bookingId)) {
      return json(422, { status: 'invalid', errors: { bookingId: 'Choose a booking to cancel.' } });
    }
    try {
      await store.cancel(auth.userId, body.bookingId);
    } catch (error) {
      return refusalResponse(error);
    }
    const row = await store.trip(auth.userId, body.bookingId);
    if (row === null) return notFound();
    return json(200, { status: 'ok', booking: carTripView(row, now().toISOString(), vault) });
  };

  return [
    { method: 'GET', path: CAR_LOCATIONS_PATH, auth: 'public', crossSite: true, credentials: false, handler: locations },
    { method: 'GET', path: CAR_SEARCH_PATH, auth: 'public', crossSite: true, credentials: false, handler: search },
    { method: 'GET', path: CAR_VEHICLE_PATH, auth: 'public', crossSite: true, credentials: false, handler: vehicle },
    { method: 'POST', path: CAR_QUOTES_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createQuote },
    { method: 'GET', path: CAR_QUOTE_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: getQuote },
    { method: 'POST', path: CAR_BOOKINGS_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: createBooking },
    { method: 'POST', path: CAR_CANCEL_PATH, auth: 'bearer', crossSite: true, credentials: false, handler: cancelBooking },
  ];
}
