// Expiry worker for flight, hotel and car rental holds and quoted bookings. Each pass calls app_flight_expire, app_hotel_expire
// and app_car_expire, which
// are safe to run from several workers at once: locked rows are skipped, not waited for. The worker runs until a pass finds nothing to expire, then
// exits. It is not scheduled or deployed by this change. Scheduling is an operational step that remains open.
//   node apps/api/src/expire-worker.ts
// Prints counts only. It never prints customer data.

import { FlightStore } from './flight-store.ts';
import { HotelStore } from './hotel-store.ts';
import { CarRentalStore } from './car-rental-store.ts';
import { psqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

export async function runExpiryUntilIdle(
  store: FlightStore,
  batch = 100,
  maxPasses = 1000,
  hotels?: HotelStore,
  cars?: CarRentalStore,
): Promise<{ holdsExpired: number; bookingsExpired: number; passes: number }> {
  let holdsExpired = 0;
  let bookingsExpired = 0;
  let passes = 0;
  for (; passes < maxPasses; passes += 1) {
    const flight = await store.expire(batch);
    const hotel = hotels === undefined ? { holdsExpired: 0, bookingsExpired: 0 } : await hotels.expire(batch);
    const car = cars === undefined ? { holdsExpired: 0, bookingsExpired: 0 } : await cars.expire(batch);
    const holds = flight.holdsExpired + hotel.holdsExpired + car.holdsExpired;
    const bookings = flight.bookingsExpired + hotel.bookingsExpired + car.bookingsExpired;
    holdsExpired += holds;
    bookingsExpired += bookings;
    if (holds === 0 && bookings === 0) break;
  }
  return { holdsExpired, bookingsExpired, passes };
}

// Only run when executed directly, not when imported by tests.
if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const sql = psqlExecutor(process.env);
  runExpiryUntilIdle(new FlightStore(sql), 100, 1000, new HotelStore(sql), new CarRentalStore(sql))
    .then((summary) => process.stdout.write(JSON.stringify({ event: 'expiry_pass', ...summary }) + '\n'))
    .catch(() => {
      process.stderr.write('go-api: expiry worker failed (no details are printed)\n');
      process.exit(1);
    });
}
