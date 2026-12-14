// Development fixtures for car rentals. Every provider, location, policy, vehicle, fleet unit and price here is a FIXTURE:
// it is not real supplier inventory, policy or price, and no supplier confirms any of it. The database migration
// (supabase/migrations/20261217000300_car_rentals.sql) seeds the same values; test/fixture-sync.test.ts keeps them equal.
// Served only when CAR_RENTAL_CATALOGUE=fixture in development.

import type { RentalPolicy, VehicleClass } from './rental-rules.ts';

export const FIXTURE_LABEL = 'Development fixture: not real inventory, policy or prices';
export const FIXTURE_PROVIDER_ID = 'fixture_provider';

export interface CarProvider {
  id: string;
  name: string;
}

export interface CarLocation {
  id: string;
  providerId: string;
  name: string;
  countryCode: 'NG' | 'GB';
  currency: 'NGN' | 'GBP';
  city: string;
  timeZone: string;
  oneWayFeeMinor: number; // charged when the return location differs from the pickup
  fullCoverPerDayMinor: number;
  youngDriverPerDayMinor: number;
}

export interface CarModel {
  id: string;
  name: string;
  category: VehicleClass;
  transmission: 'manual' | 'automatic';
  seats: number;
  luggage: number;
  doors: number;
  fuelPolicy: string;
  mileagePolicy: string;
  depositMinor: { NGN: number; GBP: number };
  excessMinor: { NGN: number; GBP: number };
  dailyRateMinor: { NGN: number; GBP: number };
}

export interface FleetUnit {
  locationId: string;
  modelId: string;
  units: number;
}

export const PROVIDERS: readonly CarProvider[] = [{ id: FIXTURE_PROVIDER_ID, name: 'Development fixture provider' }];

// Policy per provider and vehicle class. The classes deliberately differ, so tests prove the rules are configured, not fixed.
export const POLICIES: readonly RentalPolicy[] = [
  { providerId: FIXTURE_PROVIDER_ID, vehicleClass: 'economy', minDriverAge: 21, youngDriverMaxAge: 24, minLicenceMonths: 12, licenceCountries: ['NG', 'GB'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: FIXTURE_PROVIDER_ID, vehicleClass: 'compact', minDriverAge: 21, youngDriverMaxAge: 24, minLicenceMonths: 12, licenceCountries: ['NG', 'GB'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: FIXTURE_PROVIDER_ID, vehicleClass: 'suv', minDriverAge: 25, youngDriverMaxAge: null, minLicenceMonths: 24, licenceCountries: ['NG', 'GB'], maxAdditionalDrivers: 3, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
  { providerId: FIXTURE_PROVIDER_ID, vehicleClass: 'people_carrier', minDriverAge: 25, youngDriverMaxAge: null, minLicenceMonths: 24, licenceCountries: ['NG', 'GB'], maxAdditionalDrivers: 2, maxRentalDays: 28, maxAdvanceDays: 365, branchOpen: '06:00', branchClose: '22:00' },
];

export const LOCATIONS: readonly CarLocation[] = [
  { id: 'lagos_airport', providerId: FIXTURE_PROVIDER_ID, name: 'Lagos Murtala Muhammed Airport (fixture)', countryCode: 'NG', currency: 'NGN', city: 'Lagos', timeZone: 'Africa/Lagos', oneWayFeeMinor: 5000000, fullCoverPerDayMinor: 1500000, youngDriverPerDayMinor: 1000000 },
  { id: 'lagos_island', providerId: FIXTURE_PROVIDER_ID, name: 'Lagos Island City Branch (fixture)', countryCode: 'NG', currency: 'NGN', city: 'Lagos', timeZone: 'Africa/Lagos', oneWayFeeMinor: 3000000, fullCoverPerDayMinor: 1500000, youngDriverPerDayMinor: 1000000 },
  { id: 'london_stpancras', providerId: FIXTURE_PROVIDER_ID, name: 'London St Pancras Branch (fixture)', countryCode: 'GB', currency: 'GBP', city: 'London', timeZone: 'Europe/London', oneWayFeeMinor: 4000, fullCoverPerDayMinor: 1200, youngDriverPerDayMinor: 900 },
];

export const MODELS: readonly CarModel[] = [
  { id: 'economy_manual', name: 'Economy manual (fixture)', category: 'economy', transmission: 'manual', seats: 5, luggage: 2, doors: 4, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', depositMinor: { NGN: 15000000, GBP: 15000 }, excessMinor: { NGN: 50000000, GBP: 50000 }, dailyRateMinor: { NGN: 4500000, GBP: 3500 } },
  { id: 'compact_automatic', name: 'Compact automatic (fixture)', category: 'compact', transmission: 'automatic', seats: 5, luggage: 2, doors: 4, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', depositMinor: { NGN: 20000000, GBP: 20000 }, excessMinor: { NGN: 60000000, GBP: 60000 }, dailyRateMinor: { NGN: 7500000, GBP: 5500 } },
  { id: 'suv_automatic', name: 'SUV automatic (fixture)', category: 'suv', transmission: 'automatic', seats: 5, luggage: 3, doors: 5, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', depositMinor: { NGN: 35000000, GBP: 35000 }, excessMinor: { NGN: 90000000, GBP: 90000 }, dailyRateMinor: { NGN: 12000000, GBP: 8000 } },
  { id: 'people_carrier_automatic', name: 'People carrier automatic (fixture)', category: 'people_carrier', transmission: 'automatic', seats: 7, luggage: 4, doors: 5, fuelPolicy: 'Full to full', mileagePolicy: 'Unlimited mileage', depositMinor: { NGN: 45000000, GBP: 45000 }, excessMinor: { NGN: 100000000, GBP: 100000 }, dailyRateMinor: { NGN: 18000000, GBP: 9500 } },
];

// Units of each model at each branch. Lagos airport has two economy manuals, so the concurrency test can exhaust them.
export const FLEET: readonly FleetUnit[] = [
  { locationId: 'lagos_airport', modelId: 'economy_manual', units: 2 },
  { locationId: 'lagos_airport', modelId: 'compact_automatic', units: 2 },
  { locationId: 'lagos_airport', modelId: 'suv_automatic', units: 1 },
  { locationId: 'lagos_island', modelId: 'compact_automatic', units: 1 },
  { locationId: 'lagos_island', modelId: 'people_carrier_automatic', units: 1 },
  { locationId: 'london_stpancras', modelId: 'economy_manual', units: 2 },
  { locationId: 'london_stpancras', modelId: 'suv_automatic', units: 1 },
  { locationId: 'london_stpancras', modelId: 'people_carrier_automatic', units: 1 },
];

export function findLocation(id: string): CarLocation | null {
  return LOCATIONS.find((location) => location.id === id) ?? null;
}

export function findModel(id: string): CarModel | null {
  return MODELS.find((model) => model.id === id) ?? null;
}

export function findPolicy(providerId: string, vehicleClass: VehicleClass): RentalPolicy | null {
  return POLICIES.find((policy) => policy.providerId === providerId && policy.vehicleClass === vehicleClass) ?? null;
}

export function unitsAt(locationId: string, modelId: string): number {
  return FLEET.filter((unit) => unit.locationId === locationId && unit.modelId === modelId).reduce((sum, unit) => sum + unit.units, 0);
}
