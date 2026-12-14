-- Milestone 4 remediation: customer-facing local branch times.
--
-- Pickup and return are branch-local wall-clock times. They are stored as unambiguous instants. Two things change:
--   1. car_local_instant refuses a local time that does not exist (a spring clock change skips it) or that occurs twice
--      (an autumn clock change repeats it). Postgres' own "at time zone" silently moves such a time; a rental must not.
--      The refusal is GO060 (invalid_rental), so the quote and availability paths return 422 instead of a changed time.
--   2. The quote and trip reads include each branch's IANA time zone, so the API can show the branch-local time it was
--      given, in the branch's own zone, without the browser converting anything.
-- The function signatures and return types are unchanged, so existing grants and callers stay as they are.

create or replace function public.car_local_instant(p_location text, p_date date, p_time time)
returns timestamptz
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_zone text;
  v_wall timestamp := p_date + p_time;
  v_found timestamptz[] := array[]::timestamptz[];
  v_probe timestamptz;
  v_offset interval;
  v_candidate timestamptz;
  v_shift interval;
begin
  select l.time_zone into v_zone from public.car_locations l where l.id = p_location;
  if v_zone is null then
    return null;
  end if;
  -- Only the offsets in force a day either side of the wall clock time can apply to it.
  foreach v_shift in array array[interval '-1 day', interval '1 day'] loop
    v_probe := (v_wall at time zone 'UTC') + v_shift;
    v_offset := (v_probe at time zone v_zone) - (v_probe at time zone 'UTC');
    v_candidate := (v_wall - v_offset) at time zone 'UTC';
    if (v_candidate at time zone v_zone) = v_wall and not (v_candidate = any (v_found)) then
      v_found := v_found || v_candidate;
    end if;
  end loop;
  if coalesce(array_length(v_found, 1), 0) = 0 then
    raise exception 'that local time does not exist at this branch (clock change)' using errcode = 'GO060';
  end if;
  if array_length(v_found, 1) > 1 then
    raise exception 'that local time occurs twice at this branch (clock change)' using errcode = 'GO060';
  end if;
  return v_found[1];
end;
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
    'rental', jsonb_build_object('locationId', q.location_id, 'pickupLocation', pl.name, 'pickupTimeZone', pl.time_zone,
                                 'returnLocationId', q.return_location_id, 'returnLocation', rl.name, 'returnTimeZone', rl.time_zone,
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
                                 'pickupTimeZone', (select l.time_zone from public.car_locations l where l.id = q.location_id),
                                 'returnTimeZone', (select l.time_zone from public.car_locations l where l.id = q.return_location_id),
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
