-- Rolls back 20261218000000_hotel_bookings.sql. Refuses to run while any hotel quote, reservation, guest, hotel booking or
-- hotel idempotency record exists, so no customer booking or room hold is lost silently.

do $$
begin
  if exists (select 1 from public.hotel_quotes) or exists (select 1 from public.hotel_reservations)
     or exists (select 1 from public.hotel_booking_guests) then
    raise exception 'Rollback refused: hotel quotes, reservations or guests hold rows';
  end if;
  if exists (select 1 from public.bookings where product_type = 'hotel') then
    raise exception 'Rollback refused: hotel bookings exist';
  end if;
  if exists (select 1 from public.flight_idempotency where scope like 'hotel.%') then
    raise exception 'Rollback refused: hotel idempotency records exist';
  end if;
end;
$$;

drop view if exists public.hotel_live_reservations;
drop function if exists public.app_hotel_expire(integer);
drop function if exists public.app_hotel_booking_cancel(uuid, uuid);
drop function if exists public.app_hotel_trip(uuid, uuid);
drop function if exists public.app_hotel_trips(uuid);
drop function if exists public.hotel_trip_json(uuid);
drop function if exists public.app_hotel_booking_create(uuid, text, text, uuid, uuid, text, text);
drop function if exists public.app_hotel_quote_get(uuid, uuid);
drop function if exists public.app_hotel_quote_create(uuid, text, text, text, jsonb, text, text, date, date, integer, integer, jsonb, char, bigint, jsonb);
drop function if exists public.app_hotel_availability(text, text, date, date);
drop table if exists public.hotel_booking_guests;
drop table if exists public.hotel_reservations;
drop table if exists public.hotel_quotes;
drop table if exists public.hotel_room_inventory;
drop function if exists public.hotel_quotes_guard_update();
drop function if exists public.hotel_records_refuse_change();

alter table public.flight_idempotency drop constraint flight_idempotency_scope_check;
alter table public.flight_idempotency add constraint flight_idempotency_scope_check
  check (scope in ('quote.create', 'booking.create'));
