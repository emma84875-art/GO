// Expiry worker for flight holds and quoted bookings. Each pass calls app_flight_expire, which is safe to run from several
// workers at once: locked rows are skipped, not waited for. The worker runs until a pass finds nothing to expire, then
// exits. It is not scheduled or deployed by this change. Scheduling is an operational step that remains open.
//   node apps/api/src/expire-worker.ts
// Prints counts only. It never prints customer data.

import { FlightStore } from './flight-store.ts';
import { psqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

export async function runExpiryUntilIdle(store: FlightStore, batch = 100, maxPasses = 1000): Promise<{ holdsExpired: number; bookingsExpired: number; passes: number }> {
  let holdsExpired = 0;
  let bookingsExpired = 0;
  let passes = 0;
  for (; passes < maxPasses; passes += 1) {
    const result = await store.expire(batch);
    holdsExpired += result.holdsExpired;
    bookingsExpired += result.bookingsExpired;
    if (result.holdsExpired === 0 && result.bookingsExpired === 0) break;
  }
  return { holdsExpired, bookingsExpired, passes };
}

// Only run when executed directly, not when imported by tests.
if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  runExpiryUntilIdle(new FlightStore(psqlExecutor(process.env)))
    .then((summary) => process.stdout.write(JSON.stringify({ event: 'expiry_pass', ...summary }) + '\n'))
    .catch(() => {
      process.stderr.write('go-api: expiry worker failed (no details are printed)\n');
      process.exit(1);
    });
}
