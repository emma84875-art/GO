-- Security Advisor remediation (forward step; earlier migrations are not edited).
--
-- 1. Airport functions: pin the search path. Every reference inside airport_publish, airport_search and airport_lookup is
--    already schema-qualified (public.*) or a pg_catalog built-in, so the pinned path changes no result. The functions are
--    not SECURITY DEFINER, and anon, authenticated and PUBLIC already have no execute privilege on them.
--
-- 2. Backend-only tables: these tables have row level security enabled and no policy by design. The backend (service role,
--    which bypasses RLS) is the only reader and writer. Signed-in and anonymous roles have no grant on them, so they are
--    already refused. This adds an explicit restrictive deny for anon and authenticated, so the refusal is stated in the
--    policy set rather than implied by an empty one. A restrictive policy only narrows access; it cannot grant any.
--
-- Not changed here, by decision: the ten SECURITY DEFINER functions that signed-in users may execute (the MFA predicates
-- used by RLS policies, and the staff reset procedures and staff_passenger_details). Each checks the caller itself. See
-- docs/19-security-remediation.md and the advisor note in docs/38-security-advisor-review.md.

alter function public.airport_publish(uuid) set search_path = public, pg_temp;
alter function public.airport_search(text, text[], integer) set search_path = public, pg_temp;
alter function public.airport_lookup(text[]) set search_path = public, pg_temp;

do $$
declare
  t text;
begin
  foreach t in array array[
    'airport_catalogue_pointer', 'airport_dataset_versions', 'airport_staging', 'airports', 'application_holds',
    'booking_passengers', 'booking_status_history', 'car_booking_drivers', 'car_fleet', 'car_locations',
    'car_model_prices', 'car_models', 'car_quotes', 'car_rental_policies', 'car_rental_providers', 'car_reservations',
    'flight_idempotency', 'flight_quotes', 'hotel_booking_guests', 'hotel_quotes', 'hotel_reservations',
    'hotel_room_inventory', 'idempotency_records', 'payment_webhook_events', 'super_administrators'
  ]
  loop
    execute format('create policy %I on public.%I as restrictive for all to anon, authenticated using (false) with check (false)',
      t || '_no_signed_in_access', t);
  end loop;
end
$$;
