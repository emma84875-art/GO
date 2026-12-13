# Open Travel Platform: reference audit and integration decisions

## Status

The audit requested for the Open Travel Platform reference repository had not been recorded anywhere in GO before this
document. It was completed on this recovery branch. The reference was read only: it was cloned to
`/home/claude/emmakex/open-travel-platform` and never modified, pushed or merged.

## Reference

- Repository: `https://github.com/Emmakex/open-travel-platform`, read at commit `d866b82` (shallow clone).
- Licence: MIT, Copyright (c) 2026 Eduardo Yauri. Reuse is permitted with the copyright and permission notice kept.
- Trademarks: `TRADEMARKS.md` is separate from the licence. GO does not use the project's names or branding.
- Stack: Next.js (TypeScript), MongoDB, Stripe, Playwright. GO uses Postgres and Supabase, so database code is not
  reused directly.
- Scope: a travel-agency starter with catalogue, accommodation (catalogue and inventory, with booking plans in
  `lib/accommodation-booking.ts`), activities, transport, insurance, operator back office, and privacy and operations
  modules. It has no flight module.

## Already in GO (do not duplicate)

- Booking lifecycle, operation ledger, payment authority, supplier fulfilment and recovery (`packages/core`,
  `packages/payments`, `packages/fulfilment`, Phase 19 migrations).
- Shared 15-minute application holds with a database clock, and the offer-snapshot validator (Milestone 1).
- Flight search, quotes, bookings, trips and the customer journey (Milestone 2).
- Field encryption for passenger data (`packages/security`, `packages/app` passenger vault).
- Money and currency tables (`packages/core/src/money.ts`), which the reference does not have.
- Notifications, portal, support and auth packages.

## Adapted for Hotels (done in this slice)

Adapted from the reference, with attribution in each file header:

| Reference | GO | Change |
|---|---|---|
| `lib/accommodation-rules.ts`, occupancy checks | `packages/hotels/src/occupancy.ts` | Integer checks only; a child must be at or below the room child maximum age |
| `accommodationInventoryOverlaps`, remaining inventory | `packages/hotels/src/inventory.ts` | Same rule, typed for GO |
| `lib/accommodation-pricing.ts`, stay price | `packages/hotels/src/pricing.ts` | Integer minor units only. The reference uses floats and rounds with them, which GO does not accept. Seasonal and percentage rules are not included yet |
| Date helpers in the pricing file | `packages/hotels/src/nights.ts` | Calendar dates, not instants; a maximum of 28 nights |
| Accommodation catalogue (data) | `packages/hotels/src/catalogue.ts` | Invented fixture properties only, every one marked `isFixture` |
| Assertions in `scripts/accommodation-foundation-check.mjs` | `packages/hotels/test/hotels.test.ts` | Rewritten as GO tests, with extra integer-safety and fixture-label cases |
| (none) | `packages/products/src/hotel-rules.ts` | Hotel rules registered in the shared snapshot validator |

## To adapt next (Hotels, later slices)

- Traveller-to-room allocation and booking plans (`lib/accommodation-booking.ts`: `allocateTravellersToRooms`,
  `buildAccommodationBookingPlan`, `accommodationInventoryMovements`). Review before adapting: the reference's own
  docs say reservations are not part of its first slice, so this module's behaviour is unverified.
- Persistent inventory with reserve and release in one transaction. GO should do this in Postgres, using the
  existing hold functions as the pattern.

## Ideas to consider later, not adopted now

- `lib/observability.ts`, `lib/security-rate-limit.ts`: compare with GO's existing logging and rate limiting before
  deciding anything.
- Accessibility smoke tests (`tests/e2e/accessibility-*.spec.ts`) and the UX content check. Useful as a pattern for GO's
  browser tests.

## Not adopted

- Stripe code (`lib/payment-stripe.ts`). GO's payment architecture is separate, and GO takes no live payments.
- MongoDB adapters, the Next.js app and its operator screens. GO's stack is different.
- CRM and ERP adapters. They are outside GO's current scope.
- Floating-point money arithmetic.
- Any dependency. No package from the reference is added to GO.

## Licence obligations

- The MIT notice must stay with any substantial copied code. The adapted files carry an attribution comment, and this
  document records the source commit.
- Do not use the reference's name or branding in GO's customer-facing pages.
