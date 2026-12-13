-- Customer cancellation of an unpaid, held flight booking (booking_status = 'quoted').
--
-- The lifecycle edge quoted -> cancelled is part of the shared transition table (packages/core booking-lifecycle.ts,
-- rendered into 20261126000000_booking_lifecycle.sql). Nothing is paid, nothing is booked with an airline and no ticket
-- exists, so nothing is owed. Creating the booking already converted its application hold, so cancelling leaves the
-- hold alone; the quote stays used and cannot book again.

create function public.app_flight_booking_cancel(p_user uuid, p_booking uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_booking public.bookings%rowtype;
begin
  select * into v_booking
    from public.bookings
   where id = p_booking and user_id = p_user and product_type = 'flight'
     for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.booking_status = 'cancelled' then
    return jsonb_build_object('bookingId', p_booking, 'status', 'cancelled', 'changed', false);
  end if;
  if v_booking.booking_status <> 'quoted' then
    raise exception 'This booking can no longer be cancelled here' using errcode = 'GO030';
  end if;

  update public.bookings
     set booking_status = 'cancelled',
         status_reason = 'You cancelled this price hold. Nothing was paid or booked with the airline.',
         updated_at = now()
   where id = p_booking;

  return jsonb_build_object('bookingId', p_booking, 'status', 'cancelled', 'changed', true);
end;
$$;

revoke all on function public.app_flight_booking_cancel(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_flight_booking_cancel(uuid, uuid) to service_role;
