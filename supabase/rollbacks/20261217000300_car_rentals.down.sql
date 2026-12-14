-- Rolls back 20261217000300_car_rentals.sql. Refuses to run while any car rental quote, reservation, driver, car rental
-- booking or car rental idempotency record exists, so no customer booking or vehicle hold is lost silently. The fixture
-- catalogue alone may be removed with the tables.

do $$
begin
  if exists (select 1 from public.car_quotes) or exists (select 1 from public.car_reservations)
     or exists (select 1 from public.car_booking_drivers) then
    raise exception 'Rollback refused: car rental quotes, reservations or drivers hold rows';
  end if;
  if exists (select 1 from public.bookings where product_type = 'car_rental') then
    raise exception 'Rollback refused: car rental bookings exist';
  end if;
  if exists (select 1 from public.idempotency_records where scope like 'car.%') then
    raise exception 'Rollback refused: car rental idempotency records exist';
  end if;
end;
$$;

drop view if exists public.car_live_reservations;
drop function if exists public.app_car_expire(integer);
drop function if exists public.app_car_booking_cancel(uuid, uuid);
drop function if exists public.app_car_trip(uuid, uuid);
drop function if exists public.app_car_trips(uuid);
drop function if exists public.car_trip_json(uuid);
drop function if exists public.app_car_booking_create(uuid, text, text, uuid, uuid, jsonb);
drop function if exists public.app_car_quote_get(uuid, uuid);
drop function if exists public.app_car_quote_create(uuid, text, text, text, jsonb, text, text, text, date, time, date, time, boolean, jsonb);
drop function if exists public.app_car_availability(text, date, time, date, time);
drop function if exists public.app_car_catalogue();
drop function if exists public.car_normalise_facts(public.car_rental_policies, jsonb);
drop function if exists public.car_availability(text, text, timestamptz, timestamptz);
drop function if exists public.car_policy_for(text, text);
drop function if exists public.car_local_instant(text, date, time);
drop table if exists public.car_booking_drivers;
drop table if exists public.car_reservations;
drop table if exists public.car_quotes;
drop table if exists public.car_fleet;
drop table if exists public.car_model_prices;
drop table if exists public.car_models;
drop table if exists public.car_locations;
drop table if exists public.car_rental_policies;
drop table if exists public.car_rental_providers;
drop function if exists public.car_quotes_guard_update();
drop function if exists public.car_records_refuse_change();
