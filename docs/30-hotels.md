# Hotels milestone

Status: development fixtures only. No live hotel supplier, no payment, no hotel confirmation.

## What a customer can do

1. Search a fixture destination (Lagos, London) by dates, rooms, adults and children (ages 0 to 17).
2. Sort results (lowest price, star rating, name), filter by amenities, a price cap, and "only hotels with a room free".
3. Open a property, see its facts, check-in and check-out times, cancellation policy and rooms.
4. Choose a room. The price is held for 15 minutes.
5. Enter the lead guest's name, review the quote (price breakdown, cancellation, what is not done), and create a booking.
6. See the booking in Trips, and cancel it while it is a held, unpaid quote.

## Rules

- Money is integer minor units with an explicit currency (NGN kobo, GBP pence). Prices are computed on the server; a price sent by the browser is ignored.
- Occupancy is checked per room (`packages/hotels/src/stay-rules.ts`): reachable adult and child sums across rooms, child ages, maximum occupancy.
- Inventory overlap: a room is free for a stay when its free count is at least the rooms requested on every night (`app_hotel_availability`). Quotes take a per-room transaction lock, so concurrent holds cannot over-commit (`scripts/test-hotel-inventory-concurrency.sh`).
- Holds last 15 minutes on the database clock. A lapsed hold releases its nights; a lapsed booking is expired by the shared expiry worker (`app_hotel_expire`).
- Fixture inventory is enforced in the database (`hotel_room_inventory.is_fixture` must be true) and in configuration (`HOTEL_CATALOGUE=fixture` only in development; production refuses it).
- The lead guest's name is sealed with the passenger vault (AES-GCM, bound to booking and field). It is shown only to the owner, on the single-trip view.
- Every hotel view says "Development fixture". Trip facts say "Not confirmed by the hotel" and "No payment taken". No view says live rates or confirmed.

## Where the code is

- Domain: `packages/hotels/src/` (catalogue, stay-rules, pricing, search, results, occupancy, inventory, nights). Products rules: `packages/products/src/hotel-rules.ts`.
- Database: `supabase/migrations/20261218000000_hotel_bookings.sql`, rollback `supabase/rollbacks/20261218000000_hotel_bookings.down.sql`, checks `supabase/tests/hotel_bookings.sql`.
- API: `apps/api/src/hotel-app.ts`, `hotel-store.ts`, `app.ts` (trip list and single trip merge flights and hotels).
- Web: `apps/web/src/js/hotel-views.js`, `hotel-logic.js`, routes in `routes.js`, trip branches in `booking-views.js`.
- Tests: `packages/hotels/test/*`, `apps/api/test/hotel.integration.test.ts`, `apps/web/test/hotels.test.js`, `scripts/browser-hotel-journey.mjs`.

## Reference and attribution

Adapted from the Open Travel Platform reference (MIT, Copyright 2026 Eduardo Yauri, commit d866b82): occupancy rules, inventory overlap, nights, integer pricing, fixture catalogue shape, snapshot rules. See `docs/29-reference-audit.md`. Not adopted: Stripe, MongoDB, Next.js, CRM/ERP, floating-point money, new dependencies.

## Limitations

- Fixture inventory only: two properties in two cities, one property in Lagos, with fixed rooms and rates. No live supplier, no real availability.
- Lead guest name only. Other guests are not collected.
- No taxes, fees, seasonal or percentage rules; the breakdown is room lines per night and per child.
- Cancellation is supported only while the booking is a held, unpaid quote.
- The price cap in the filter compares totals across currencies in major units; a mixed-currency result set is not converted.
- The production frontend bundle contains the fixture destination and property list (it is not served by the production API, which refuses the catalogue).
- Hotel availability reuses the shared `flight_idempotency` table with two new scopes (`hotel.quote.create`, `hotel.booking.create`).
