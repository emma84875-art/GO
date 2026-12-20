// Car rental search: input parsing, result building, filtering and sorting. Pure, so the browser runs the same code.
// Availability and the catalogue come from the database (through the API); nothing here is a supplier's answer.

import { billableDays, rentalDateErrors, rentalHours, VEHICLE_CLASSES, type RentalPolicy, type VehicleClass } from './rental-rules.ts';
import { priceRental, type RentalPrice } from './pricing.ts';

export const CAR_SORTS = ['price', 'capacity', 'category'] as const;
export type CarSort = (typeof CAR_SORTS)[number];
export const TRANSMISSIONS = ['any', 'manual', 'automatic'] as const;

export interface CarSearchInput {
  location: string;
  returnLocation: string;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
}

export interface CatalogueLocation {
  id: string;
  providerId: string;
  name: string;
  countryCode: string;
  currency: 'NGN' | 'GBP';
  city: string;
  timeZone: string;
  oneWayFeeMinor: number;
  fullCoverPerDayMinor: number;
  youngDriverPerDayMinor: number;
}

export interface CatalogueModel {
  id: string;
  name: string;
  category: VehicleClass;
  transmission: 'manual' | 'automatic';
  seats: number;
  luggage: number;
  doors: number;
  fuelPolicy: string;
  mileagePolicy: string;
  prices: Array<{ currency: 'NGN' | 'GBP'; dailyRateMinor: number; depositMinor: number; excessMinor: number }>;
}

export interface CarCatalogue {
  locations: CatalogueLocation[];
  models: CatalogueModel[];
  fleet: Array<{ locationId: string; modelId: string; units: number }>;
  policies: Array<RentalPolicy & { providerId: string }>;
}

export interface CarAvailabilityRow {
  modelId: string;
  units: number;
  free: number;
}

export interface CarVehicleResult {
  modelId: string;
  name: string;
  category: VehicleClass;
  transmission: 'manual' | 'automatic';
  seats: number;
  luggage: number;
  doors: number;
  fuelPolicy: string;
  mileagePolicy: string;
  currency: 'NGN' | 'GBP';
  deposit: { amountMinor: number };
  excess: { amountMinor: number };
  free: number;
  // The price for the rental without full cover and without young driver fees (neither is known before the drivers are entered).
  basePrice: RentalPrice;
}

export type CarSearchParse = { ok: true; input: CarSearchInput } | { ok: false; errors: Record<string, string> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const ID = /^[a-z][a-z0-9_]{1,39}$/;

// Validates the search fields. Dates and times are checked against every policy of the pickup provider (the strictest
// answer wins), because branch hours and the rental window are configured per provider and may differ by vehicle class.
export function parseCarSearch(raw: Record<string, unknown>, today: string, policies: readonly RentalPolicy[]): CarSearchParse {
  const errors: Record<string, string> = {};
  const str = (key: string): string => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const input: CarSearchInput = {
    location: str('location'),
    returnLocation: str('returnLocation') || str('location'),
    pickupDate: str('pickupDate'),
    pickupTime: str('pickupTime'),
    returnDate: str('returnDate'),
    returnTime: str('returnTime'),
  };
  if (!ID.test(input.location)) errors.location = 'Choose a pickup location.';
  if (!ID.test(input.returnLocation)) errors.returnLocation = 'Choose a return location.';
  if (!DATE.test(input.pickupDate)) errors.pickupDate = 'Enter a valid pickup date.';
  if (!TIME.test(input.pickupTime)) errors.pickupTime = 'Choose a pickup time.';
  if (!DATE.test(input.returnDate)) errors.returnDate = 'Enter a valid return date.';
  if (!TIME.test(input.returnTime)) errors.returnTime = 'Choose a return time.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  for (const policy of policies) {
    const found = rentalDateErrors(input.pickupDate, input.pickupTime, input.returnDate, input.returnTime, today, policy);
    for (const [key, message] of Object.entries(found)) errors[key] ??= message;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, input };
}

export function oneWay(input: CarSearchInput): boolean {
  return input.location !== input.returnLocation;
}

// Results for every model stocked at the pickup branch. A model with no free vehicle is listed with free 0 so the customer
// sees why it cannot be booked. Prices are the base price for the rental, computed in integer minor units.
export function buildCarResults(input: CarSearchInput, catalogue: CarCatalogue, availability: readonly CarAvailabilityRow[], policies: readonly RentalPolicy[]): CarVehicleResult[] {
  const location = catalogue.locations.find((item) => item.id === input.location);
  if (location === undefined) return [];
  const provider = location.providerId;
  const policyByClass = new Map(policies.filter((policy) => policy.providerId === provider).map((policy) => [policy.vehicleClass, policy]));
  const results: CarVehicleResult[] = [];
  for (const row of availability) {
    const model = catalogue.models.find((item) => item.id === row.modelId);
    if (model === undefined) continue;
    const policy = policyByClass.get(model.category);
    if (policy === undefined) continue;
    const price = model.prices.find((entry) => entry.currency === location.currency);
    if (price === undefined) continue;
    const hours = rentalHours(input.pickupDate, input.pickupTime, input.returnDate, input.returnTime, policy);
    if (hours === null || billableDays(hours) > policy.maxRentalDays) continue;
    const returnLocation = catalogue.locations.find((item) => item.id === input.returnLocation);
    if (returnLocation === undefined || returnLocation.countryCode !== location.countryCode || returnLocation.providerId !== provider) continue;
    results.push({
      modelId: model.id,
      name: model.name,
      category: model.category,
      transmission: model.transmission,
      seats: model.seats,
      luggage: model.luggage,
      doors: model.doors,
      fuelPolicy: model.fuelPolicy,
      mileagePolicy: model.mileagePolicy,
      currency: location.currency,
      deposit: { amountMinor: price.depositMinor },
      excess: { amountMinor: price.excessMinor },
      free: row.free,
      basePrice: priceRental({
        currency: location.currency,
        dailyRateMinor: price.dailyRateMinor,
        fullCoverPerDayMinor: location.fullCoverPerDayMinor,
        youngDriverPerDayMinor: location.youngDriverPerDayMinor,
        oneWayFeeMinor: location.oneWayFeeMinor,
        hours,
        includeFullCover: false,
        youngDriverCount: 0,
        oneWay: oneWay(input),
      }),
    });
  }
  return results;
}

export interface CarFilters {
  category?: VehicleClass;
  transmission?: 'manual' | 'automatic';
  minSeats?: number;
  maxTotalMinor?: number; // compared with the base price, in the pickup branch's currency
  availableOnly?: boolean;
}

export function filterCarResults(results: readonly CarVehicleResult[], filters: CarFilters): CarVehicleResult[] {
  return results.filter((result) =>
    (filters.category === undefined || result.category === filters.category)
    && (filters.transmission === undefined || result.transmission === filters.transmission)
    && (filters.minSeats === undefined || result.seats >= filters.minSeats)
    && (filters.maxTotalMinor === undefined || result.basePrice.totalMinor <= filters.maxTotalMinor)
    && (filters.availableOnly !== true || result.free > 0));
}

const CATEGORY_ORDER: readonly VehicleClass[] = VEHICLE_CLASSES;

// Price: lowest base price first. Capacity: most seats first. Category: the fixed category order, then price.
export function sortCarResults(results: readonly CarVehicleResult[], sort: CarSort): CarVehicleResult[] {
  const copy = [...results];
  const byPrice = (a: CarVehicleResult, b: CarVehicleResult) => a.basePrice.totalMinor - b.basePrice.totalMinor || a.modelId.localeCompare(b.modelId);
  if (sort === 'capacity') return copy.sort((a, b) => b.seats - a.seats || byPrice(a, b));
  if (sort === 'category') return copy.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || byPrice(a, b));
  return copy.sort(byPrice);
}
