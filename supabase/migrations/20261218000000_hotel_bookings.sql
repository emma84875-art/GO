-- Milestone 3 (GO multi-product backend rebuild): hotel quotes, hotel bookings and room inventory.
--
-- A hotel quote is an application hold (20261215000000_application_holds.sql) plus the server-priced stay. Creating a quote
-- reserves one room per night for the hold's lifetime: a row per night in hotel_reservations. A reservation is live while
-- its hold is active and unexpired, or while the booking made from it is still held and unexpired. A reservation stops
-- counting the moment its hold expires, its booking expires, or the booking is cancelled, with no clean-up job needed.
--
-- Concurrency: every quote and every availability decision for one room type runs under one transaction-scoped advisory
-- lock on that room type, so two customers can never both take the last room. Availability is re-read after the lock is
-- taken, in the same transaction as the insert.
--
-- Inventory here is development inventory only (is_fixture must be true). No supplier is called, no room is held at a
-- property, nothing is paid and nothing is confirmed by a hotel. Those states stay unreachable until their prerequisites
-- exist.
--
-- Idempotency records are shared with flights (flight_idempotency), with two new scopes, so one replay rule covers both.

-- 1. Room inventory. Development fixtures only. The room counts match packages/hotels/src/catalogue.ts.
create table public.hotel_room_inventory (
  property_id     text not null check (length(property_id) between 1 and 80),
  room_type_id    text not null check (length(room_type_id) between 1 and 80),
  capacity_rooms  integer not null check (capacity_rooms between 0 and 1000),
  is_fixture      boolean not null default true check (is_fixture),
  primary key (property_id, room_type_id)
);

insert into public.hotel_room_inventory (property_id, room_type_id, capacity_rooms) values
  ('fixture_lagos_marina', 'standard_double', 3),
  ('fixture_lagos_marina', 'family_room', 2),
  ('fixture_london_river', 'classic_double', 2);

-- 2. Quotes. The quote id is the hold id, so one hold is one quote.
create table public.hotel_quotes (
  hold_id          uuid primary key references public.application_holds (id) on delete restrict,
  user_id          uuid not null references public.profiles (id) on delete restrict,
  property_id      text not null,
  room_type_id     text not null,
  check_in         date not null,
  check_out        date not null,
  nights           integer not null check (nights between 1 and 28),
  rooms            integer not null check (rooms between 1 and 4),
  adults           integer not null check (adults between 1 and 8),
  child_ages       jsonb not null check (jsonb_typeof(child_ages) = 'array' and jsonb_array_length(child_ages) <= 8),
  offer_snapshot   jsonb not null check (jsonb_typeof(offer_snapshot) = 'object'),
  currency         char(3) not null references public.currency_codes (code),
  amount_minor     bigint not null check (amount_minor > 0),
  breakdown        jsonb not null check (jsonb_typeof(breakdown) = 'object'),
  booking_id       uuid references public.bookings (id) on delete restrict,
  created_at       timestamptz not null default now(),
  constraint hotel_quotes_stay check (check_out = check_in + nights),
  foreign key (property_id, room_type_id) references public.hotel_room_inventory (property_id, room_type_id)
);
create index hotel_quotes_user_idx on public.hotel_quotes (user_id, created_at desc);

-- 3. Reservations: one row per room per night while the quote holds the room.
create table public.hotel_reservations (
  hold_id       uuid not null references public.application_holds (id) on delete restrict,
  property_id   text not null,
  room_type_id  text not null,
  night         date not null,
  rooms         integer not null check (rooms between 1 and 4),
  primary key (hold_id, night),
  foreign key (property_id, room_type_id) references public.hotel_room_inventory (property_id, room_type_id)
);
create index hotel_reservations_room_night_idx on public.hotel_reservations (property_id, room_type_id, night);

-- 4. Lead guest. Sealed by the API (AES-256-GCM, bound to booking and field). Append-only: never changes after booking.
create table public.hotel_booking_guests (
  booking_id           uuid primary key references public.bookings (id) on delete restrict,
  first_name_sealed    text not null check (length(first_name_sealed) between 1 and 2000),
  last_name_sealed     text not null check (length(last_name_sealed) between 1 and 2000),
  created_at           timestamptz not null default now()
);

-- 5. Scopes for the shared idempotency table.
alter table public.flight_idempotency drop constraint flight_idempotency_scope_check;
alter table public.flight_idempotency add constraint flight_idempotency_scope_check
  check (scope in ('quote.create', 'booking.create', 'hotel.quote.create', 'hotel.booking.create'));

-- 6. Triggers: inventory is fixed, quotes change once, reservations and guests are append-only.
create function public.hotel_quotes_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.hold_id is distinct from old.hold_id or new.user_id is distinct from old.user_id
     or new.property_id is distinct from old.property_id or new.room_type_id is distinct from old.room_type_id
     or new.check_in is distinct from old.check_in or new.check_out is distinct from old.check_out
     or new.nights is distinct from old.nights or new.rooms is distinct from old.rooms
     or new.adults is distinct from old.adults or new.child_ages is distinct from old.child_ages
     or new.offer_snapshot is distinct from old.offer_snapshot or new.currency is distinct from old.currency
     or new.amount_minor is distinct from old.amount_minor or new.breakdown is distinct from old.breakdown
     or new.created_at is distinct from old.created_at then
    raise exception 'a hotel quote is fixed once created' using errcode = 'check_violation';
  end if;
  if old.booking_id is not null and new.booking_id is distinct from old.booking_id then
    raise exception 'a hotel quote is used by one booking only' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger hotel_quotes_guard_update
  before update on public.hotel_quotes
  for each row execute function public.hotel_quotes_guard_update();

create function public.hotel_records_refuse_change()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception '% is append-only or not deleted', tg_table_name using errcode = 'check_violation';
end;
$$;

create trigger hotel_quotes_refuse_delete
  before delete on public.hotel_quotes
  for each row execute function public.hotel_records_refuse_change();
create trigger hotel_reservations_append_only
  before update or delete on public.hotel_reservations
  for each row execute function public.hotel_records_refuse_change();
create trigger hotel_booking_guests_append_only
  before update or delete on public.hotel_booking_guests
  for each row execute function public.hotel_records_refuse_change();
create trigger hotel_room_inventory_fixed
  before update or delete on public.hotel_room_inventory
  for each row execute function public.hotel_records_refuse_change();

-- 7. Access. Only the service role (the API) reads or writes these tables.
alter table public.hotel_room_inventory enable row level security;
alter table public.hotel_quotes enable row level security;
alter table public.hotel_reservations enable row level security;
alter table public.hotel_booking_guests enable row level security;
revoke all on public.hotel_room_inventory, public.hotel_quotes, public.hotel_reservations, public.hotel_booking_guests
  from anon, authenticated;
grant select on public.hotel_room_inventory to service_role;
grant select, insert, update on public.hotel_quotes to service_role;
grant select, insert on public.hotel_reservations, public.hotel_booking_guests to service_role;

-- 8. Live reservations. The single rule for when a room counts as taken.
create view public.hotel_live_reservations as
select res.hold_id, res.property_id, res.room_type_id, res.night, res.rooms
  from public.hotel_reservations res
  join public.application_holds h on h.id = res.hold_id
 where (h.status = 'active' and h.expires_at > now())
    or (h.status = 'converted' and exists (
         select 1 from public.bookings b
          where b.application_hold_id = h.id
            and b.booking_status not in ('cancelled', 'expired', 'failed')
            and not (b.booking_status = 'quoted' and b.hold_expires_at <= now())));

revoke all on public.hotel_live_reservations from public, anon, authenticated;
grant select on public.hotel_live_reservations to service_role;

-- 9. Functions.

-- Rooms of one room type that are free for every night of the stay: the lowest remaining count on any night.
create function public.app_hotel_availability(p_property text, p_room text, p_check_in date, p_check_out date)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_nights integer;
  v_free integer;
begin
  v_nights := p_check_out - p_check_in;
  if v_nights is null or v_nights < 1 or v_nights > 28 then
    raise exception 'a stay must be 1 to 28 nights' using errcode = 'invalid_parameter_value';
  end if;

  select coalesce(min(i.capacity_rooms - coalesce(taken.rooms, 0)), 0)::integer
    into v_free
    from public.hotel_room_inventory i
    cross join generate_series(p_check_in, p_check_out - 1, interval '1 day') as n(night)
    left join lateral (
      select sum(l.rooms) as rooms
        from public.hotel_live_reservations l
       where l.property_id = i.property_id and l.room_type_id = i.room_type_id and l.night = n.night::date
    ) taken on true
   where i.property_id = p_property and i.room_type_id = p_room;

  return greatest(coalesce(v_free, 0), 0);
end;
$$;

-- Creates a quote: an application hold, one reservation per night, and the server-priced stay. Refuses with GO040 when
-- the rooms are not free for the whole stay. The room type is locked for the rest of the transaction.
create function public.app_hotel_quote_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_offer_ref text,
  p_offer_snapshot jsonb,
  p_property text,
  p_room text,
  p_check_in date,
  p_check_out date,
  p_rooms integer,
  p_adults integer,
  p_child_ages jsonb,
  p_currency char(3),
  p_amount_minor bigint,
  p_breakdown jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_hold public.application_holds;
  v_free integer;
  v_nights integer;
begin
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  v_replay := public.flight_idempotent_replay(p_user, 'hotel.quote.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('quoteId', v_replay, 'replayed', true);
  end if;

  v_nights := p_check_out - p_check_in;
  if v_nights is null or v_nights < 1 or v_nights > 28 or p_rooms < 1 or p_rooms > 4 then
    raise exception 'stay or room count is out of range' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.hotel_room_inventory where property_id = p_property and room_type_id = p_room) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  -- One decision at a time per room type: the availability read below sees every quote and booking committed before it.
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:' || p_property || ':' || p_room, 0));
  v_free := public.app_hotel_availability(p_property, p_room, p_check_in, p_check_out);
  if v_free < p_rooms then
    raise exception 'these rooms are not free for the whole stay' using errcode = 'GO040';
  end if;

  insert into public.application_holds (user_id, product_type, offer_ref)
    values (p_user, 'hotel', p_offer_ref)
    returning * into v_hold;

  insert into public.hotel_quotes (hold_id, user_id, property_id, room_type_id, check_in, check_out, nights, rooms, adults,
                                   child_ages, offer_snapshot, currency, amount_minor, breakdown)
    values (v_hold.id, p_user, p_property, p_room, p_check_in, p_check_out, v_nights, p_rooms, p_adults,
            p_child_ages, p_offer_snapshot, p_currency, p_amount_minor, p_breakdown);

  insert into public.hotel_reservations (hold_id, property_id, room_type_id, night, rooms)
    select v_hold.id, p_property, p_room, n::date, p_rooms
      from generate_series(p_check_in, p_check_out - 1, interval '1 day') as n;

  insert into public.flight_idempotency (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'hotel.quote.create', p_key, p_hash, v_hold.id);

  return jsonb_build_object('quoteId', v_hold.id, 'expiresAtUtc', v_hold.expires_at, 'replayed', false);
end;
$$;

create function public.app_hotel_quote_get(p_user uuid, p_quote uuid)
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
    'stay', jsonb_build_object('propertyId', q.property_id, 'roomTypeId', q.room_type_id, 'checkIn', q.check_in,
                               'checkOut', q.check_out, 'nights', q.nights, 'rooms', q.rooms, 'adults', q.adults,
                               'childAges', q.child_ages),
    'offer', q.offer_snapshot,
    'bookingId', q.booking_id
  )
  from public.hotel_quotes q
  join public.application_holds h on h.id = q.hold_id
  where q.hold_id = p_quote and q.user_id = p_user
$$;

-- Creates a booking from a live quote. The hold converts in this transaction, so the reservations stay live for the
-- booking's own hold window. The lead guest arrives sealed.
create function public.app_hotel_booking_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_booking_id uuid,
  p_quote uuid,
  p_first_name_sealed text,
  p_last_name_sealed text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_quote public.hotel_quotes;
  v_hold public.application_holds;
begin
  v_replay := public.flight_idempotent_replay(p_user, 'hotel.booking.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('bookingId', v_replay, 'replayed', true);
  end if;

  select * into v_quote from public.hotel_quotes where hold_id = p_quote and user_id = p_user for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if v_quote.booking_id is not null then
    raise exception 'quote already used' using errcode = 'GO011';
  end if;

  -- Refuses an expired or closed hold with GO010. Nothing below runs in that case.
  begin
    v_hold := public.app_hold_close(p_quote, 'converted');
  exception when check_violation then
    raise exception 'the price hold has expired' using errcode = 'GO010';
  end;

  insert into public.bookings (id, user_id, booking_status, product_type, display_currency, display_amount_minor,
                               offer_snapshot, application_hold_id, hold_expires_at)
    values (p_booking_id, p_user, 'draft', 'hotel', v_quote.currency, v_quote.amount_minor,
            v_quote.offer_snapshot, p_quote, v_hold.expires_at);

  update public.bookings
     set booking_status = 'quoted',
         quoted_at = now(),
         status_reason = 'Room held. Not paid and not confirmed by the property yet.',
         updated_at = now()
   where id = p_booking_id;

  insert into public.hotel_booking_guests (booking_id, first_name_sealed, last_name_sealed)
    values (p_booking_id, p_first_name_sealed, p_last_name_sealed);

  update public.hotel_quotes set booking_id = p_booking_id where hold_id = p_quote;

  insert into public.flight_idempotency (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'hotel.booking.create', p_key, p_hash, p_booking_id);

  return jsonb_build_object('bookingId', p_booking_id, 'holdExpiresAtUtc', v_hold.expires_at, 'replayed', false);
end;
$$;

create function public.hotel_trip_json(p_booking uuid)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id,
    'productType', 'hotel',
    'status', b.booking_status,
    'statusReason', b.status_reason,
    'quotedAtUtc', b.quoted_at,
    'holdExpiresAtUtc', b.hold_expires_at,
    'currency', b.display_currency,
    'amountMinor', b.display_amount_minor,
    'offer', b.offer_snapshot,
    'createdAtUtc', b.created_at,
    'stay', jsonb_build_object('propertyId', q.property_id, 'roomTypeId', q.room_type_id, 'checkIn', q.check_in,
                               'checkOut', q.check_out, 'nights', q.nights, 'rooms', q.rooms, 'adults', q.adults,
                               'childAges', q.child_ages),
    'guest', jsonb_build_object('firstNameSealed', g.first_name_sealed, 'lastNameSealed', g.last_name_sealed)
  )
  from public.bookings b
  join public.hotel_quotes q on q.booking_id = b.id
  left join public.hotel_booking_guests g on g.booking_id = b.id
  where b.id = p_booking
$$;

create function public.app_hotel_trips(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(t.trip order by t.created_at desc), '[]'::jsonb)
  from (
    select b.created_at, public.hotel_trip_json(b.id) as trip
    from public.bookings b
    where b.user_id = p_user and b.product_type = 'hotel'
  ) t
$$;

create function public.app_hotel_trip(p_user uuid, p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.hotel_trip_json(b.id)
  from public.bookings b
  where b.id = p_booking and b.user_id = p_user and b.product_type = 'hotel'
$$;

-- Cancels an unpaid, held hotel booking. Nothing is paid and nothing is confirmed, so nothing is owed. Its reservations
-- stop counting because the booking is cancelled (see hotel_live_reservations). Cancelling twice changes nothing.
create function public.app_hotel_booking_cancel(p_user uuid, p_booking uuid)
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
   where id = p_booking and user_id = p_user and product_type = 'hotel'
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
         status_reason = 'You cancelled this room hold. Nothing was paid or confirmed with the property.',
         updated_at = now()
   where id = p_booking;

  return jsonb_build_object('bookingId', p_booking, 'status', 'cancelled', 'changed', true);
end;
$$;

-- Expiry for hotel bookings: expires due holds, then moves quoted hotel bookings whose hold has passed to 'expired'.
-- Locked rows are skipped, so parallel workers never expire the same booking twice.
create function public.app_hotel_expire(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_holds integer;
  v_bookings integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'p_limit must be between 1 and 1000' using errcode = 'invalid_parameter_value';
  end if;

  v_holds := public.app_hold_expire_due(p_limit);

  with due as (
    select b.id
    from public.bookings b
    where b.product_type = 'hotel' and b.booking_status = 'quoted' and b.hold_expires_at <= now()
    order by b.hold_expires_at, b.id
    limit p_limit
    for update skip locked
  ),
  expired as (
    update public.bookings b
       set booking_status = 'expired',
           status_reason = 'The room hold expired before payment. Search again for current rooms.',
           updated_at = now()
      from due
     where b.id = due.id
    returning b.id
  )
  select count(*) into v_bookings from expired;

  return jsonb_build_object('holdsExpired', v_holds, 'bookingsExpired', v_bookings);
end;
$$;

revoke all on function public.app_hotel_availability(text, text, date, date) from public, anon, authenticated;
revoke all on function public.app_hotel_quote_create(uuid, text, text, text, jsonb, text, text, date, date, integer, integer, jsonb, char, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.app_hotel_quote_get(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_hotel_booking_create(uuid, text, text, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.hotel_trip_json(uuid) from public, anon, authenticated;
revoke all on function public.app_hotel_trips(uuid) from public, anon, authenticated;
revoke all on function public.app_hotel_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_hotel_booking_cancel(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_hotel_expire(integer) from public, anon, authenticated;
grant execute on function public.app_hotel_availability(text, text, date, date) to service_role;
grant execute on function public.app_hotel_quote_create(uuid, text, text, text, jsonb, text, text, date, date, integer, integer, jsonb, char, bigint, jsonb) to service_role;
grant execute on function public.app_hotel_quote_get(uuid, uuid) to service_role;
grant execute on function public.app_hotel_booking_create(uuid, text, text, uuid, uuid, text, text) to service_role;
grant execute on function public.app_hotel_trips(uuid) to service_role;
grant execute on function public.app_hotel_trip(uuid, uuid) to service_role;
grant execute on function public.app_hotel_booking_cancel(uuid, uuid) to service_role;
grant execute on function public.app_hotel_expire(integer) to service_role;
