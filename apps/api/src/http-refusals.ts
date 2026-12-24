// Maps a store refusal to a customer-safe HTTP answer. Anything else is an internal error with no details.
import type { RouteResult } from '../../../packages/http/src/server.ts';
import { StoreRefusalError } from './json-store.ts';

const json = (status: number, body: unknown): RouteResult => ({ status, body });

export function refusalResponse(error: unknown): RouteResult {
  // Anything that is not a refusal is an unexpected failure. It is rethrown so the HTTP server answers with its generic 500
  // and reports the failure to the internal-error hook (error-log.ts). It is never turned into a 500 here, which would skip that.
  if (!(error instanceof StoreRefusalError)) throw error;
  switch (error.refusal) {
    case 'not_found':
      return json(404, { status: 'not_found', message: 'We could not find that.' });
    case 'hold_expired':
      return json(409, { status: 'hold_expired', message: 'Your price hold has ended. Search again for current prices.' });
    case 'quote_used':
      return json(409, { status: 'quote_used', message: 'This fare has already been booked.' });
    case 'passenger_mismatch':
      return json(422, { status: 'invalid', errors: { passengers: 'The number of travellers does not match this fare.' } });
    case 'not_cancellable':
      return json(409, { status: 'not_cancellable', message: 'This booking can no longer be cancelled here. It may have ended or moved on.' });
    case 'idempotency_conflict':
      return json(409, { status: 'idempotency_conflict', message: 'This request key was used for a different request. Start again.' });
    case 'sold_out':
      return json(409, { status: 'sold_out', message: 'Those rooms are no longer free for these dates. Search again for current rooms.' });
    case 'driver_ineligible':
      return json(422, { status: 'driver_ineligible', message: 'One or more drivers do not meet the requirements for this rental. Check the driver details.' });
    case 'invalid_rental':
      return json(422, { status: 'invalid', message: 'This rental cannot be booked for those times or length. Search again.' });
    case 'catalogue_unavailable':
      return json(503, { status: 'unavailable', message: 'The airport list is not available right now.' });
  }
}
