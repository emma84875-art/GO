# 31. Car rentals (development fixture)

Status: the customer journey runs end to end in the development build against GO's fixture catalogue. Nothing is paid,
nothing is confirmed with a rental provider, and no provider is called. Production configuration refuses the fixture.

## What a customer can do

1. Search by pickup branch, return branch (or the same branch), pickup and return date and time. Branch hours and the
   rental window are checked against the provider's policy before any vehicle is shown.
2. Filter by category, transmission, seats, maximum total and availability, and sort by price, seats or category.
   Filters and sort are kept in the URL, so a link restores the page.
3. Open a vehicle to see its terms: mileage, fuel, deposit, excess, basic and full cover, cancellation, and who can drive.
4. Choose full cover, enter the drivers (lead renter first, then any additional drivers up to the provider's limit).
5. Review the price, which is calculated by the database, and hold the vehicle for 15 minutes.
6. Book the held vehicle. The booking appears in Trips as held, not confirmed.
7. Cancel a held, unpaid vehicle. Cancelling releases it at once.

## Driver rules are policy, not code

- Eligibility (minimum age, young driver band, minimum licence period, licence countries, maximum additional drivers,
  maximum rental length, advance booking window, branch hours) is stored per provider and vehicle class in
  `car_rental_policies`. The domain rules in `packages/car-rentals/src/rental-rules.ts` read a `RentalPolicy`; they hold
  no universal age, licence or country constants.
- Search validates against every policy of the pickup provider, and the strictest answer wins.
- Quote and booking look up the policy for the vehicle's class (`car_policy_for`) and refuse with `driver_ineligible`
  (GO050) or `invalid_rental` (GO060). Refusals name no person and echo no driver value.
- The browser runs no eligibility rule of its own. It shows the policy the API returns and the API's refusal text.

## Driver privacy

- Names, dates of birth, licence numbers, and licence dates are sealed with the passenger vault (`PassengerVault`,
  AES-256-GCM, field-level, bound to the booking id, the driver position 1 to 4, and the field name through the
  additional authenticated data `car-driver:<bookingId>:<position>:<field>`). A sealed value cannot be moved to another
  booking, position or field.
- The database keeps the sealed fields and the derived facts that the rules need (age on pickup, licence months, licence
  country, licence valid on return, young driver). The facts are fixed at quote time. A booking must present the same
  facts, or it is refused with GO050.
- Only the lead renter's first and last name are opened, and only in the owner's single-trip view. Trip lists show no names.
- Responses never echo driver values. Idempotency hashes exclude personal data. The offer snapshot refuses personal keys
  (`driver_data_not_allowed`).
- The browser keeps driver details in memory for the page session only. They are not written to local storage, session
  storage, a URL or a log. The browser journey checks that no licence number appears in any API response or in storage.

## Money

- Amounts are integer minor units with an explicit currency (NGN and GBP).
- The database computes the price from its own rates: daily rate × billable days, full cover per day, young driver fee
  per day, and one-way fee. The API compares its own calculation with the database amount and returns an internal error
  on any difference.

## Data model

Migration `supabase/migrations/20261217000300_car_rentals.sql` adds providers, policies, locations, models and prices,
fleet, quotes, reservations (a `[pickup, return)` period per vehicle unit), booking drivers (append-only), and functions for
catalogue, availability, quote, booking, trips, cancellation and expiry. Rollback:
`supabase/rollbacks/20261217000300_car_rentals.down.sql`, which refuses while any car row exists.

Concurrency: a per-model advisory lock serialises quotes, so no vehicle is over-committed. The concurrency script
(`scripts/test-car-rental-concurrency.sh`) races six customers for two vehicles, and three expiry workers for two lapsed
bookings.

## Verification

- `npm run test:unit`: includes `packages/car-rentals/test/*`, `packages/products/test/car-rental-rules.test.ts`,
  `packages/app/test/car-driver-vault.unit.test.ts` and `apps/web/test/car-rentals.test.js`.
- `scripts/test-db.sh`: builds from every migration, runs the car database checks (`supabase/tests/car_rentals.sql`),
  rolls the car migration back and forward again, runs the concurrency script, and runs the car API integration test
  (`apps/api/test/car-rental.integration.test.ts`).
- `scripts/run-flight-journey.sh` (as root): runs the Flights, Hotels and Car Rental browser journeys on desktop and
  phone-sized viewports, including the no-horizontal-scroll, no-live-inventory-claim, no-storage-leak and no-licence-leak
  checks.
- `npm run build:web` last, to produce the production bundle.

## Limitations

- Fixtures only. There is no rental provider connection, no live fleet, and no live rates. The fixture label appears on
  every car page.
- No payment. Deposits and full cover are shown, not taken. Nothing is confirmed with a provider.
- A one-way rental uses the pickup branch's fleet only. The return branch's fleet is not checked for the return.
- The young driver fee is shown on the vehicle page as conditional, and added once the drivers are entered.
- The API rate limit is raised to 1000 per minute in the development journey runner only (`API_RATE_LIMIT`). The production
  default is unchanged.
- Trip times are shown in UTC clock time on the trip pages. Branch local time is used for validation and pricing, not for display.
