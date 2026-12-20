// Car rental pricing in integer minor units. Every amount carries its currency. Pure, so the browser can use it too.

import { billableDays } from './rental-rules.ts';

export type Currency = 'NGN' | 'GBP';

export interface PriceLine {
  code: 'daily_rate' | 'full_cover' | 'young_driver' | 'one_way_fee';
  label: string;
  amountMinor: number;
}

export interface RentalPrice {
  currency: Currency;
  billableDays: number;
  lines: PriceLine[];
  totalMinor: number;
}

export interface PriceInput {
  currency: Currency;
  dailyRateMinor: number;
  fullCoverPerDayMinor: number;
  youngDriverPerDayMinor: number;
  oneWayFeeMinor: number;
  hours: number;
  includeFullCover: boolean;
  youngDriverCount: number; // young drivers pay the fee once per day, not per driver
  oneWay: boolean;
}

export function priceRental(input: PriceInput): RentalPrice {
  const days = billableDays(input.hours);
  const lines: PriceLine[] = [{ code: 'daily_rate', label: `${days} day${days === 1 ? '' : 's'} at the daily rate`, amountMinor: input.dailyRateMinor * days }];
  if (input.includeFullCover) lines.push({ code: 'full_cover', label: 'Full cover insurance', amountMinor: input.fullCoverPerDayMinor * days });
  if (input.youngDriverCount > 0) lines.push({ code: 'young_driver', label: 'Young driver fee', amountMinor: input.youngDriverPerDayMinor * days });
  if (input.oneWay) lines.push({ code: 'one_way_fee', label: 'One-way rental fee', amountMinor: input.oneWayFeeMinor });
  const totalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0);
  return { currency: input.currency, billableDays: days, lines, totalMinor };
}
