-- Rolls back 20261217000000_flight_booking_cancel.sql: drops the cancel function. The quoted -> cancelled lifecycle edge
-- is part of the shared lifecycle migration and stays. Refuses while any flight booking is cancelled, so no
-- cancellation is lost silently.

do $$
begin
  if exists (select 1 from public.bookings where product_type = 'flight' and booking_status = 'cancelled') then
    raise exception 'Refusing rollback: cancelled flight bookings exist';
  end if;
end;
$$;

drop function if exists public.app_flight_booking_cancel(uuid, uuid);
