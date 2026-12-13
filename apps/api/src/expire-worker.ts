// Expiry worker for flight and hotel holds and quoted bookings. Each pass calls app_flight_expire and app_hotel_expire, which
// are safe to run from several workers at once: locked rows are skipped, not waited for. The worker runs until a pass finds nothing to expire, then
// exits. It is not scheduled or deployed by this change. Scheduling is an operational step that remains open.
//   node apps/api/src/expire-worker.ts
// Prints counts only. It never prints customer data.

import { FlightStore } from './flight-store.ts';
import { HotelStore } from './hotel-store.ts';
import { psqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

export async function runExpiryUntilIdle(
  store: FlightStore,
  batch = 100,
  maxPasses = 1000,
  hotels?: HotelStore,
): Promise<{ holdsExpired: number; bookingsExpired: number; passes: number }> {
  let holdsExpired = 0;
  let bookingsExpired = 0;
  let passes = 0;
  for (; passes < maxPasses; passes += 1) {
    const flight = await store.expire(batch);
    const hotel = hotels === undefined ? { holdsExpired: 0, bookingsExpired: 0 } : await hotels.expire(batch);
    holdsExpired += flight.holdsExpired + hotel.holdsExpired;
    bookingsExpired += flight.bookingsExpired + hotel.bookingsExpired;
    if (flight.holdsExpired + hotel.holdsExpired === 0 && flight.bookingsExpired + hotel.bookingsExpired === 0) break;
  }
  return { holdsExpired, bookingsExpired, passes };
}

// Only run when executed directly, not when imported by tests.
if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const sql = psqlExecutor(process.env);
  runExpiryUntilIdle(new FlightStore(sql), 100, 1000, new HotelStore(sql))
    .then((summary) => process.stdout.write(JSON.stringify({ event: 'expiry_pass', ...summary }) + '\n'))
    .catch(() => {
      process.stderr.write('go-api: expiry worker failed (no details are printed)\n');
      process.exit(1);
    });
}
