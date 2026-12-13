// Pure quote and passenger rules for flights. No database, no supplier and no clock are read here: callers pass the
// date and the offer. The API uses these to check passengers against the search that produced the quote, and to present
// a price breakdown that never shows an unconfirmed amount as confirmed.

import { ageOn, passengerTypeFor, type PassengerType } from '../../core/src/passenger.ts';
import { applyFees } from '../../core/src/pricing.ts';
import { formatMoney } from '../../core/src/money.ts';
import { UNDECIDED_FEE_POLICY, buildBookingSummary } from './booking-summary.ts';
import type { Offer } from './supplier.ts';

export interface PassengerMixCounts {
  readonly adults: number;
  readonly children: number;
  readonly infants: number;
}

export interface PassengerDetailsInput {
  readonly type: PassengerType;
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth: string; // YYYY-MM-DD
}

export type PassengerCheck =
  | { readonly ok: true; readonly passengers: readonly PassengerDetailsInput[] }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>> };

// Letters from any script, plus spaces, hyphens, apostrophes and full stops. Matches packages/core passenger rules.
const NAME_PATTERN = /^[\p{L}][\p{L}\s'.-]*[\p{L}]$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PASSENGER_TYPES: readonly PassengerType[] = ['adult', 'child', 'infant'];

export function mixTotal(mix: PassengerMixCounts): number {
  return mix.adults + mix.children + mix.infants;
}

function isRealDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function checkName(value: unknown): string | null {
  if (typeof value !== 'string') return 'Enter the name as it appears on the travel document.';
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 50) return 'Names must be between 2 and 50 characters.';
  if (!NAME_PATTERN.test(trimmed)) return 'Names may contain letters, spaces, hyphens, apostrophes and full stops only.';
  return null;
}

// Checks the passengers the customer entered against the mix of the search that produced the quote. Each traveller's
// type must match their age on the travel date, and the counts of each type must match the mix exactly.
export function checkPassengers(
  input: unknown,
  mix: PassengerMixCounts,
  travelDate: string,
  today: string,
): PassengerCheck {
  const errors: Record<string, string> = {};
  if (!Array.isArray(input)) return { ok: false, errors: { passengers: 'Enter every traveller.' } };
  if (input.length !== mixTotal(mix)) {
    errors.passengers = `This search is for ${mixTotal(mix)} traveller${mixTotal(mix) === 1 ? '' : 's'}. Enter details for each one.`;
  }

  const passengers: PassengerDetailsInput[] = [];
  input.forEach((raw, index) => {
    const field = (name: string) => `passengers.${index}.${name}`;
    const p = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

    const firstError = checkName(p.firstName);
    if (firstError) errors[field('firstName')] = firstError;
    const lastError = checkName(p.lastName);
    if (lastError) errors[field('lastName')] = lastError;

    if (typeof p.dateOfBirth !== 'string' || !isRealDate(p.dateOfBirth)) {
      errors[field('dateOfBirth')] = 'Enter a real date of birth.';
    } else if (p.dateOfBirth > today) {
      errors[field('dateOfBirth')] = 'Date of birth cannot be in the future.';
    } else {
      const expected = passengerTypeFor(ageOn(p.dateOfBirth, travelDate));
      if (p.type !== expected) {
        errors[field('dateOfBirth')] = `On the travel date this traveller is ${expected === 'adult' ? '12 or over' : expected === 'child' ? 'aged 2 to 11' : 'under 2'}. Check the date of birth.`;
      }
    }
    if (!PASSENGER_TYPES.includes(p.type as PassengerType)) errors[field('type')] = 'Choose a traveller type.';

    passengers.push({
      type: p.type as PassengerType,
      firstName: typeof p.firstName === 'string' ? p.firstName.trim() : '',
      lastName: typeof p.lastName === 'string' ? p.lastName.trim() : '',
      dateOfBirth: typeof p.dateOfBirth === 'string' ? p.dateOfBirth : '',
    });
  });

  if (Object.keys(errors).length === 0) {
    const counted: Record<PassengerType, number> = { adult: 0, child: 0, infant: 0 };
    for (const p of passengers) counted[p.type] += 1;
    if (counted.adult !== mix.adults || counted.child !== mix.children || counted.infant !== mix.infants) {
      errors.passengers = 'The traveller types do not match this search. Check each traveller.';
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, passengers };
}

export interface QuoteBreakdown {
  readonly currency: string;
  readonly fareMinor: number;
  readonly serviceFeeMinor: number;
  readonly totalMinor: number;
  readonly lines: readonly { readonly label: string; readonly value: string }[];
  readonly taxes: 'not_confirmed';
  readonly notes: readonly string[];
}

// The price the customer sees and pays later. Taxes are never added as zero: they are reported as not confirmed.
export function quoteBreakdown(offer: Offer): QuoteBreakdown {
  const summary = buildBookingSummary(offer, UNDECIDED_FEE_POLICY);
  const { fee, total } = applyFees(offer.displayPrice, UNDECIDED_FEE_POLICY);
  return {
    currency: summary.currency,
    fareMinor: offer.displayPrice.amountMinor,
    serviceFeeMinor: fee.amountMinor,
    totalMinor: total.amountMinor,
    lines: [
      { label: 'Fare', value: summary.fare },
      { label: 'GO service fee', value: summary.serviceFee },
      { label: 'Taxes and airline charges', value: 'Not confirmed by the airline' },
      { label: 'Total fare, excluding unconfirmed taxes', value: formatMoney(total) },
    ],
    taxes: 'not_confirmed',
    notes: summary.notes,
  };
}
