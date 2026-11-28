// International phone validation. Accepts E.164 (+ then up to 15 digits) after
// removing spaces, dashes, brackets and dots. Country codes come from the full ISO 3166-1
// list in countries.ts. Dialling codes are not held here: no code reads them, and no
// verified dialling-code source is in the repository.

import { ISO_COUNTRIES, isKnownCountry } from './countries.ts';

export type Country = (typeof ISO_COUNTRIES)[number];
export const COUNTRIES = ISO_COUNTRIES;
export { isKnownCountry };

export interface PhoneResult {
  readonly valid: boolean;
  readonly error?: string;
  readonly e164?: string;
}

export function normalisePhone(input: string): string {
  return input.replace(/[\s\-().]/g, '');
}

export function validateInternationalPhone(input: string): PhoneResult {
  const compact = normalisePhone(input);
  if (compact.length === 0) return { valid: false, error: 'Enter a phone number.' };
  if (!compact.startsWith('+')) {
    return { valid: false, error: 'Include the country code, starting with +.' };
  }
  const digits = compact.slice(1);
  if (!/^[1-9]\d*$/.test(digits)) {
    return { valid: false, error: 'Use digits only after the +, and do not start with 0 after the +.' };
  }
  if (digits.length < 8 || digits.length > 15) {
    return { valid: false, error: 'A phone number must have between 8 and 15 digits after the country code.' };
  }
  return { valid: true, e164: `+${digits}` };
}
