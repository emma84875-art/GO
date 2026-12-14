// Offer snapshot envelope. Every product's offer snapshot shares this outer shape, so validation and storage are common.
// The product-specific body is validated by that product's own rules. Until a product's milestone passes, its rules are
// absent and the envelope is refused with product_rules_not_implemented. Nothing here accepts supplier inventory, a
// supplier order, a booking reference, a ticket number, a capture or a supplier confirmation: those fields are refused
// wherever they appear, at any depth, because GO has no supplier or payment capability yet.

import { isProductType, type ProductType } from './product-types.ts';
import { flightProductIssues } from './flight-rules.ts';
import { hotelProductIssues } from './hotel-rules.ts';
import { carRentalProductIssues } from './car-rental-rules.ts';

export interface OfferSnapshotEnvelope {
  productType: ProductType;
  currency: string;
  amountMinor: number;
  validUntilUtc: string;
  // True for development fixtures. A fixture is never presented as real supplier inventory.
  isFixture: boolean;
  product: Record<string, unknown>;
}

export type SnapshotIssueCode =
  | 'invalid_shape'
  | 'unknown_product_type'
  | 'invalid_currency'
  | 'invalid_amount'
  | 'invalid_expiry'
  | 'fixture_flag_required'
  | 'forbidden_field'
  | 'product_rules_not_implemented'
  | 'invalid_product_body'
  | 'driver_data_not_allowed'
  | 'live_inventory_not_enabled';

export interface SnapshotIssue {
  code: SnapshotIssueCode;
  path: string;
}

// Fields that would claim supplier or payment facts GO has not established. Matched case-insensitively at any depth.
export const FORBIDDEN_SNAPSHOT_FIELDS: readonly string[] = [
  'supplierorderid',
  'supplierbookingreference',
  'pnr',
  'bookingreference',
  'ticketnumber',
  'ticketnumbers',
  'ticketcoverage',
  'capturedminor',
  'paymentcaptured',
  'supplierconfirmed',
  'confirmed',
  'inventoryconfirmed',
];

type ProductRules = (product: Record<string, unknown>) => SnapshotIssue[];

// Product-specific rule sets. Empty until each product's milestone adds its own rules.
const PRODUCT_RULES: Partial<Record<ProductType, ProductRules>> = {
  flight: flightProductIssues,
  hotel: hotelProductIssues,
  car_rental: carRentalProductIssues,
};

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findForbiddenFields(value: unknown, path: string, out: SnapshotIssue[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findForbiddenFields(item, `${path}[${index}]`, out));
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_SNAPSHOT_FIELDS.includes(key.toLowerCase())) {
      out.push({ code: 'forbidden_field', path: childPath });
    }
    findForbiddenFields(child, childPath, out);
  }
}

// Returns every issue found. An empty list means the snapshot is acceptable for its product.
export function validateOfferSnapshot(input: unknown): SnapshotIssue[] {
  if (!isPlainObject(input)) return [{ code: 'invalid_shape', path: '' }];

  const issues: SnapshotIssue[] = [];

  if (!isProductType(input.productType)) {
    issues.push({ code: 'unknown_product_type', path: 'productType' });
  }
  if (typeof input.currency !== 'string' || !CURRENCY_PATTERN.test(input.currency)) {
    issues.push({ code: 'invalid_currency', path: 'currency' });
  }
  if (!Number.isSafeInteger(input.amountMinor) || (input.amountMinor as number) < 0) {
    issues.push({ code: 'invalid_amount', path: 'amountMinor' });
  }
  if (typeof input.validUntilUtc !== 'string' || Number.isNaN(Date.parse(input.validUntilUtc))) {
    issues.push({ code: 'invalid_expiry', path: 'validUntilUtc' });
  }
  if (typeof input.isFixture !== 'boolean') {
    issues.push({ code: 'fixture_flag_required', path: 'isFixture' });
  }
  if (!isPlainObject(input.product)) {
    issues.push({ code: 'invalid_shape', path: 'product' });
  }

  // No product has live supplier inventory enabled in this build. A non-fixture offer is refused for every product.
  if (input.isFixture === false) {
    issues.push({ code: 'live_inventory_not_enabled', path: 'isFixture' });
  }

  findForbiddenFields(input, '', issues);

  if (issues.length > 0) return issues;

  const productType = input.productType as ProductType;
  const rules = PRODUCT_RULES[productType];
  if (!rules) return [{ code: 'product_rules_not_implemented', path: 'productType' }];
  return rules(input.product as Record<string, unknown>);
}
