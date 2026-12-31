-- Security Advisor remediation (migration 20261231000000). Run after every migration has been applied.
-- Checks the state the migration creates, and that signed-in roles are still refused the backend-only tables.

do $$
declare
  f record;
  t text;
begin
  -- The three airport functions have a pinned search path.
  for f in select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('airport_publish', 'airport_search', 'airport_lookup') loop
    assert f.proconfig is not null and 'search_path=public, pg_temp' = any (f.proconfig), 'search path is not pinned: ' || f.proname;
  end loop;

  -- Every backend-only table has the restrictive deny policy for anon and authenticated.
  foreach t in array array[
    'airport_catalogue_pointer', 'airport_dataset_versions', 'airport_staging', 'airports', 'application_holds',
    'booking_passengers', 'booking_status_history', 'car_booking_drivers', 'car_fleet', 'car_locations',
    'car_model_prices', 'car_models', 'car_quotes', 'car_rental_policies', 'car_rental_providers', 'car_reservations',
    'flight_idempotency', 'flight_quotes', 'hotel_booking_guests', 'hotel_quotes', 'hotel_reservations',
    'hotel_room_inventory', 'idempotency_records', 'payment_webhook_events', 'super_administrators'
  ]
  loop
    assert exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = t || '_no_signed_in_access'
        and permissive = 'RESTRICTIVE' and roles @> array['anon', 'authenticated']::name[] and qual = 'false'
    ), 'missing deny policy on ' || t;
  end loop;

  -- No table in public has row level security enabled with no policy at all.
  assert not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      and not exists (select 1 from pg_policy pl where pl.polrelid = c.oid)
  ), 'a public table has RLS enabled and no policy';

  raise notice 'Security advisor remediation checks passed.';
end $$;

-- A signed-in role still cannot read the backend-only catalogue, with the deny policy in place.
set role authenticated;
do $$
begin
  perform 1 from public.airports limit 1;
  raise exception 'airports are readable by authenticated';
exception when insufficient_privilege then null;
end $$;
reset role;
