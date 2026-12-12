// The five GO products. Each has its own domain rules, search, offers, pricing and booking lifecycle. Shared
// infrastructure (holds, idempotency, audit, errors) is reused across them, but nothing product-specific lives here.

export const PRODUCT_TYPES = ['flight', 'hotel', 'car_rental', 'holiday_package', 'cruise'] as const;

export type ProductType = (typeof PRODUCT_TYPES)[number];

export function isProductType(value: unknown): value is ProductType {
  return typeof value === 'string' && (PRODUCT_TYPES as readonly string[]).includes(value);
}

// Milestone status per product, recorded in docs/28. A product is not usable by the API until its own milestone passes.
export type ProductMilestone = 'shared_foundation' | 'flights' | 'hotels' | 'car_rentals' | 'holiday_packages' | 'cruises';

export const PRODUCT_MILESTONE: Readonly<Record<ProductType, ProductMilestone>> = {
  flight: 'flights',
  hotel: 'hotels',
  car_rental: 'car_rentals',
  holiday_package: 'holiday_packages',
  cruise: 'cruises',
};
