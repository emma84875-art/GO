-- Milestone 2 (GO multi-product backend rebuild): flight quotes and flight bookings.
--
-- A flight quote is a 15-minute application hold (20261215000000_application_holds.sql) plus the server-priced offer.
-- A flight booking is a row in the existing booking lifecycle, created as 'draft' and moved to 'quoted' in the same
-- transaction (the lifecycle accepts no other starting state). It holds the passengers sealed by the API, never plain text.
-- A quoted booking expires with its hold if it is not paid. Nothing here calls a supplier, takes payment, confirms a
-- booking with an airline, or issues a ticket. Those states stay unreachable until their real prerequisites exist.
--
-- Every write is a security-definer function with an explicit owner check, an idempotency record and an advisory lock on
-- (user, key), so two identical requests running at the same moment produce one quote or one booking.

-- 1. bookings: which product a booking belongs to, and the hold it was made from.
alter table public.bookings add column product_type text check (product_type in ('flight', 'hotel', 'car_rental', 'holiday_package', 'cruise'));
-- Existing bookings predate the product field and are flight bookings. New code always sets it explicitly.
update public.bookings set product_type = 'flight' where product_type is null;
alter table public.bookings alter column product_type set default 'flight', alter column product_type set not null;
alter table public.bookings add column application_hold_id uuid references public.application_holds (id);
create index bookings_product_status_idx on public.bookings (product_type, booking_status);

-- 2. Quotes. The quote id is the hold id, so one hold is one quote.
create table public.flight_quotes (
  hold_id          uuid primary key references public.application_holds (id) on delete restrict,
  user_id          uuid not null references public.profiles (id) on delete restrict,
  offer_snapshot   jsonb not null check (jsonb_typeof(offer_snapshot) = 'object'),
  currency         char(3) not null references public.currency_codes (code),
  amount_minor     bigint not null check (amount_minor > 0),
  breakdown        jsonb not null check (jsonb_typeof(breakdown) = 'object'),
  passenger_mix    jsonb not null check (jsonb_typeof(passenger_mix) = 'object'),
  cabin            text not null check (cabin in ('economy', 'premium_economy', 'business', 'first')),
  booking_id       uuid references public.bookings (id) on delete restrict,
  created_at       timestamptz not null default now()
);
create index flight_quotes_user_idx on public.flight_quotes (user_id, created_at desc);

-- 3. Passengers. Names and date of birth are sealed by the API (AES-256-GCM, bound to booking, position and field).
-- Append-only: a booking's passengers never change after creation.
create table public.booking_passengers (
  booking_id              uuid not null references public.bookings (id) on delete restrict,
  position                smallint not null check (position >= 1),
  passenger_type          text not null check (passenger_type in ('adult', 'child', 'infant')),
  first_name_sealed       text not null check (length(first_name_sealed) between 1 and 2000),
  last_name_sealed        text not null check (length(last_name_sealed) between 1 and 2000),
  date_of_birth_sealed    text not null check (length(date_of_birth_sealed) between 1 and 2000),
  primary key (booking_id, position)
);

-- 4. Idempotency records. One result per (user, operation, key). A repeat with a different body is a conflict.
create table public.flight_idempotency (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  scope            text not null check (scope in ('quote.create', 'booking.create')),
  idempotency_key  text not null check (length(idempotency_key) between 8 and 128),
  request_hash     text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  result_id        uuid not null,
  created_at       timestamptz not null default now(),
  primary key (user_id, scope, idempotency_key)
);

-- Append-only tables: no update, no delete, no truncate.
create function public.flight_records_are_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'check_violation';
end;
$$;

create trigger booking_passengers_append_only
  before update or delete on public.booking_passengers
  for each row execute function public.flight_records_are_append_only();
create trigger flight_idempotency_append_only
  before update or delete on public.flight_idempotency
  for each row execute function public.flight_records_are_append_only();

-- Quotes change once: booking_id may be set from null, and nothing else changes.
create function public.flight_quotes_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.hold_id is distinct from old.hold_id or new.user_id is distinct from old.user_id
     or new.offer_snapshot is distinct from old.offer_snapshot or new.currency is distinct from old.currency
     or new.amount_minor is distinct from old.amount_minor or new.breakdown is distinct from old.breakdown
     or new.passenger_mix is distinct from old.passenger_mix or new.cabin is distinct from old.cabin
     or new.created_at is distinct from old.created_at then
    raise exception 'a flight quote is fixed once created' using errcode = 'check_violation';
  end if;
  if old.booking_id is not null and new.booking_id is distinct from old.booking_id then
    raise exception 'a flight quote is used by one booking only' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger flight_quotes_guard_update
  before update on public.flight_quotes
  for each row execute function public.flight_quotes_guard_update();

create function public.flight_quotes_refuse_delete()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'flight quotes are not deleted' using errcode = 'check_violation';
end;
$$;

create trigger flight_quotes_refuse_delete
  before delete on public.flight_quotes
  for each row execute function public.flight_quotes_refuse_delete();

alter table public.flight_quotes enable row level security;
alter table public.booking_passengers enable row level security;
alter table public.flight_idempotency enable row level security;
revoke all on public.flight_quotes, public.booking_passengers, public.flight_idempotency from anon, authenticated;
grant select, insert, update on public.flight_quotes, public.booking_passengers, public.flight_idempotency to service_role;

-- 5. Functions.

-- Shared guard: serialises the same (user, scope, key) and returns the earlier result for a repeat. Raises for a conflict.
-- Returns the stored result id, or null when the key is new.
create function public.flight_idempotent_replay(p_user uuid, p_scope text, p_key text, p_hash text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.flight_idempotency;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_scope || ':' || p_key, 0));
  select * into v_row from public.flight_idempotency
   where user_id = p_user and scope = p_scope and idempotency_key = p_key;
  if not found then
    return null;
  end if;
  if v_row.request_hash <> p_hash then
    raise exception 'idempotency key reused with a different request' using errcode = 'GO020';
  end if;
  return v_row.result_id;
end;
$$;

-- Creates a quote: one application hold (15 minutes, database clock) and the server-priced offer. Returns the quote id,
-- the expiry and whether this call replayed an earlier one.
create function public.app_flight_quote_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_offer_ref text,
  p_offer_snapshot jsonb,
  p_currency char(3),
  p_amount_minor bigint,
  p_breakdown jsonb,
  p_passenger_mix jsonb,
  p_cabin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_hold public.application_holds;
begin
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  v_replay := public.flight_idempotent_replay(p_user, 'quote.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('quoteId', v_replay, 'replayed', true);
  end if;

  insert into public.application_holds (user_id, product_type, offer_ref)
    values (p_user, 'flight', p_offer_ref)
    returning * into v_hold;

  insert into public.flight_quotes (hold_id, user_id, offer_snapshot, currency, amount_minor, breakdown, passenger_mix, cabin)
    values (v_hold.id, p_user, p_offer_snapshot, p_currency, p_amount_minor, p_breakdown, p_passenger_mix, p_cabin);

  insert into public.flight_idempotency (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'quote.create', p_key, p_hash, v_hold.id);

  return jsonb_build_object('quoteId', v_hold.id, 'expiresAtUtc', v_hold.expires_at, 'replayed', false);
end;
$$;

-- Reads one quote for its owner only. Another user's quote is reported as not found, not as forbidden.
create function public.app_flight_quote_get(p_user uuid, p_quote uuid)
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
    'passengerMix', q.passenger_mix,
    'cabin', q.cabin,
    'offer', q.offer_snapshot,
    'bookingId', q.booking_id
  )
  from public.flight_quotes q
  join public.application_holds h on h.id = q.hold_id
  where q.hold_id = p_quote and q.user_id = p_user
$$;

-- Creates a booking from a live quote. The hold must still be active on the database clock (app_hold_close refuses it
-- otherwise). The booking starts as 'draft' and moves to 'quoted' in this transaction. Passengers arrive sealed.
create function public.app_flight_booking_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_booking_id uuid,
  p_quote uuid,
  p_passengers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_quote public.flight_quotes;
  v_hold public.application_holds;
  v_expected integer;
  v_count integer;
begin
  v_replay := public.flight_idempotent_replay(p_user, 'booking.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('bookingId', v_replay, 'replayed', true);
  end if;

  select * into v_quote from public.flight_quotes where hold_id = p_quote and user_id = p_user for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if v_quote.booking_id is not null then
    raise exception 'quote already used' using errcode = 'GO011';
  end if;

  v_expected := coalesce((v_quote.passenger_mix->>'adults')::integer, 0)
              + coalesce((v_quote.passenger_mix->>'children')::integer, 0)
              + coalesce((v_quote.passenger_mix->>'infants')::integer, 0);
  v_count := jsonb_array_length(coalesce(p_passengers, '[]'::jsonb));
  if v_count <> v_expected then
    raise exception 'passenger count does not match the quote' using errcode = 'GO012';
  end if;

  -- Refuses an expired or closed hold with GO010 or check_violation. Nothing below runs in that case.
  begin
    v_hold := public.app_hold_close(p_quote, 'converted');
  exception when check_violation then
    raise exception 'the price hold has expired' using errcode = 'GO010';
  end;

  insert into public.bookings (id, user_id, booking_status, product_type, display_currency, display_amount_minor,
                               offer_snapshot, application_hold_id, hold_expires_at)
    values (p_booking_id, p_user, 'draft', 'flight', v_quote.currency, v_quote.amount_minor,
            v_quote.offer_snapshot, p_quote, v_hold.expires_at);

  update public.bookings
     set booking_status = 'quoted',
         quoted_at = now(),
         status_reason = 'Price held. Not paid and not booked with the airline yet.',
         updated_at = now()
   where id = p_booking_id;

  insert into public.booking_passengers (booking_id, position, passenger_type, first_name_sealed, last_name_sealed, date_of_birth_sealed)
    select p_booking_id,
           (p->>'position')::smallint,
           p->>'type',
           p->>'firstNameSealed',
           p->>'lastNameSealed',
           p->>'dateOfBirthSealed'
      from jsonb_array_elements(p_passengers) as p;

  update public.flight_quotes set booking_id = p_booking_id where hold_id = p_quote;

  insert into public.flight_idempotency (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'booking.create', p_key, p_hash, p_booking_id);

  return jsonb_build_object('bookingId', p_booking_id, 'holdExpiresAtUtc', v_hold.expires_at, 'replayed', false);
end;
$$;

create function public.flight_trip_json(p_booking uuid)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id,
    'status', b.booking_status,
    'statusReason', b.status_reason,
    'quotedAtUtc', b.quoted_at,
    'holdExpiresAtUtc', b.hold_expires_at,
    'currency', b.display_currency,
    'amountMinor', b.display_amount_minor,
    'offer', b.offer_snapshot,
    'createdAtUtc', b.created_at,
    'passengers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'position', p.position,
        'type', p.passenger_type,
        'firstNameSealed', p.first_name_sealed,
        'lastNameSealed', p.last_name_sealed,
        'dateOfBirthSealed', p.date_of_birth_sealed) order by p.position)
      from public.booking_passengers p where p.booking_id = b.id), '[]'::jsonb)
  )
  from public.bookings b
  where b.id = p_booking
$$;

-- The customer's own flight bookings, newest first. Passenger fields stay sealed; the API opens them.
create function public.app_flight_trips(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(t.trip order by t.created_at desc), '[]'::jsonb)
  from (
    select b.created_at, public.flight_trip_json(b.id) as trip
    from public.bookings b
    where b.user_id = p_user and b.product_type = 'flight'
  ) t
$$;

create function public.app_flight_trip(p_user uuid, p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.flight_trip_json(b.id)
  from public.bookings b
  where b.id = p_booking and b.user_id = p_user and b.product_type = 'flight'
$$;

-- Expiry for flight bookings: expires due price holds, then moves quoted flight bookings whose hold has passed to 'expired'.
-- Runs in one transaction. Bookings are locked with SKIP LOCKED, so parallel workers never expire the same booking twice.
create function public.app_flight_expire(p_limit integer default 100)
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
    where b.product_type = 'flight' and b.booking_status = 'quoted' and b.hold_expires_at <= now()
    order by b.hold_expires_at, b.id
    limit p_limit
    for update skip locked
  ),
  expired as (
    update public.bookings b
       set booking_status = 'expired',
           status_reason = 'The price hold expired before payment. Search again for current prices.',
           updated_at = now()
      from due
     where b.id = due.id
    returning b.id
  )
  select count(*) into v_bookings from expired;

  return jsonb_build_object('holdsExpired', v_holds, 'bookingsExpired', v_bookings);
end;
$$;

revoke all on function public.flight_idempotent_replay(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.app_flight_quote_create(uuid, text, text, text, jsonb, char, bigint, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.app_flight_quote_get(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_flight_booking_create(uuid, text, text, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.app_flight_trips(uuid) from public, anon, authenticated;
revoke all on function public.app_flight_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.flight_trip_json(uuid) from public, anon, authenticated;
revoke all on function public.app_flight_expire(integer) from public, anon, authenticated;
grant execute on function public.app_flight_quote_create(uuid, text, text, text, jsonb, char, bigint, jsonb, jsonb, text) to service_role;
grant execute on function public.app_flight_quote_get(uuid, uuid) to service_role;
grant execute on function public.app_flight_booking_create(uuid, text, text, uuid, uuid, jsonb) to service_role;
grant execute on function public.app_flight_trips(uuid) to service_role;
grant execute on function public.app_flight_trip(uuid, uuid) to service_role;
grant execute on function public.app_flight_expire(integer) to service_role;
