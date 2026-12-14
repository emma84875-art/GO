-- Rollback for 20261217000400_car_rental_local_times.sql. Restores the three definitions exactly as migration
-- 20261217000300 created them: the unguarded local instant, the quote read without zones, and the trip view without zones.

create or replace function public.car_local_instant(p_location text, p_date date, p_time time)
returns timestamptz
language sql
stable
set search_path = public, pg_temp
as $$
  select (p_date + p_time) at time zone l.time_zone
    from public.car_locations l
   where l.id = p_location
$$;

create or replace function public.app_car_quote_get(p_user uuid, p_quote uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'quoteId', q.hold_id,
    'status', case when q.booking_id is not null then 'booked'
                   when h.status = 'active' and h.expires_at > now() then 'held'
                   else 'expired' end,
    'expiresAtUtc', h.expires_at,
    'currency', q.currency,
    'amountMinor', q.amount_minor,
    'breakdown', q.breakdown,
    'rental', jsonb_build_object('locationId', q.location_id, 'returnLocationId', q.return_location_id,
                                 'modelId', q.model_id, 'vehicleClass', q.vehicle_class,
                                 'pickupAtUtc', q.pickup_at, 'returnAtUtc', q.return_at,
                                 'billableDays', q.billable_days, 'includeFullCover', q.include_full_cover,
                                 'oneWay', q.one_way, 'youngDriverCount', q.young_driver_count,
                                 'driverCount', jsonb_array_length(q.driver_facts)),
    'offer', q.offer_snapshot,
    'bookingId', q.booking_id
  )
  from public.car_quotes q
  join public.application_holds h on h.id = q.hold_id
  where q.hold_id = p_quote and q.user_id = p_user
$$;

create or replace function public.car_trip_json(p_booking uuid)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id,
    'productType', 'car_rental',
    'status', b.booking_status,
    'statusReason', b.status_reason,
    'quotedAtUtc', b.quoted_at,
    'holdExpiresAtUtc', b.hold_expires_at,
    'currency', b.display_currency,
    'amountMinor', b.display_amount_minor,
    'offer', b.offer_snapshot,
    'createdAtUtc', b.created_at,
    'rental', jsonb_build_object('locationId', q.location_id, 'pickupLocation', pl.name,
                                 'returnLocationId', q.return_location_id, 'returnLocation', rl.name,
                                 'modelId', q.model_id, 'modelName', m.name, 'vehicleClass', q.vehicle_class,
                                 'pickupAtUtc', q.pickup_at, 'returnAtUtc', q.return_at, 'billableDays', q.billable_days,
                                 'includeFullCover', q.include_full_cover, 'oneWay', q.one_way,
                                 'youngDriverCount', q.young_driver_count),
    'breakdown', q.breakdown,
    'driverCount', (select count(*) from public.car_booking_drivers d where d.booking_id = b.id),
    'leadDriver', (select jsonb_build_object('firstNameSealed', d.first_name_sealed, 'lastNameSealed', d.last_name_sealed)
                     from public.car_booking_drivers d where d.booking_id = b.id and d.position = 1)
  )
  from public.bookings b
  join public.car_quotes q on q.booking_id = b.id
  join public.car_locations pl on pl.id = q.location_id
  join public.car_locations rl on rl.id = q.return_location_id
  join public.car_models m on m.id = q.model_id
  where b.id = p_booking
$$;
