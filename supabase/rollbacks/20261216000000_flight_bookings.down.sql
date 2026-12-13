-- Rolls back 20261216000000_flight_bookings.sql. Refuses to run while any flight quote, passenger, idempotency record or
-- flight booking exists, so no customer booking is lost silently.

do $$
begin
  if exists (select 1 from public.flight_quotes) or exists (select 1 from public.booking_passengers)
     or exists (select 1 from public.flight_idempotency) then
    raise exception 'Rollback refused: flight quotes, passengers or idempotency records hold rows';
  end if;
  if exists (select 1 from public.bookings where product_type = 'flight' or application_hold_id is not null) then
    raise exception 'Rollback refused: bookings hold product or hold links that this rollback would drop';
  end if;
end;
$$;

drop function if exists public.app_flight_expire(integer);
drop function if exists public.app_flight_trip(uuid, uuid);
drop function if exists public.app_flight_trips(uuid);
drop function if exists public.flight_trip_json(uuid);
drop function if exists public.app_flight_booking_create(uuid, text, text, uuid, uuid, jsonb);
drop function if exists public.app_flight_quote_get(uuid, uuid);
drop function if exists public.app_flight_quote_create(uuid, text, text, text, jsonb, char, bigint, jsonb, jsonb, text);
drop function if exists public.flight_idempotent_replay(uuid, text, text, text);
drop table if exists public.booking_passengers;
drop table if exists public.flight_idempotency;
drop table if exists public.flight_quotes;
drop function if exists public.flight_quotes_refuse_delete();
drop function if exists public.flight_quotes_guard_update();
drop function if exists public.flight_records_are_append_only();
drop index if exists public.bookings_product_status_idx;
alter table public.bookings drop column if exists application_hold_id;
alter table public.bookings drop column if exists product_type;
