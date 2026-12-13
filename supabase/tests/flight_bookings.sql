-- Milestone 2 flight quote and booking checks. Runs in one transaction and rolls back. Expects every migration applied,
-- including 20261216000000_flight_bookings.sql. Each failed check raises an exception. The rows are fixture data, not
-- customer data. Times are moved with triggers off, which needs a superuser, as the test runner uses.
begin;

create or replace function pg_temp.expect_error(p_sql text, p_expected_state text, p_label text)
returns void
language plpgsql
as $$
begin
  execute p_sql;
  raise exception 'FAILED %: expected an error', p_label;
exception
  when others then
    if sqlstate <> p_expected_state then
      raise exception 'FAILED %: expected sqlstate %, got % (%)', p_label, p_expected_state, sqlstate, sqlerrm;
    end if;
end;
$$;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000016a1'),
  ('00000000-0000-0000-0000-0000000016a2');
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000016a1'),
  ('00000000-0000-0000-0000-0000000016a2')
on conflict do nothing;

-- Fixed fixture values for the checks. The hash has the shape the API produces (64 lower-case hex digits).
do $$
declare
  v_owner constant uuid := '00000000-0000-0000-0000-0000000016a1';
  v_other constant uuid := '00000000-0000-0000-0000-0000000016a2';
  v_mix constant jsonb := '{"adults": 2, "children": 0, "infants": 0}';
  v_offer constant jsonb := '{"id": "fixture_LOS_LHR_economy_2_ow", "product": {"tripType": "one_way"}}';
  v_breakdown constant jsonb := '{"fare": "NGN 1,000,000.00", "total": "NGN 1,000,000.00"}';
  v_hash_a constant text := repeat('a', 64);
  v_hash_b constant text := repeat('b', 64);
  v_quote jsonb;
  v_quote_id uuid;
  v_again jsonb;
  v_booking jsonb;
  v_booking_id uuid;
  v_passengers jsonb := '[
    {"position": 1, "type": "adult", "firstNameSealed": "s1", "lastNameSealed": "s2", "dateOfBirthSealed": "s3"},
    {"position": 2, "type": "adult", "firstNameSealed": "s4", "lastNameSealed": "s5", "dateOfBirthSealed": "s6"}
  ]';
  v_trips jsonb;
  v_status text;
  v_count integer;
begin
  -- 1. A quote creates one active 15-minute flight hold, and the quote is held.
  v_quote := public.app_flight_quote_create(v_owner, 'quote-key-0001', v_hash_a, 'fixture_LOS_LHR_economy_2_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy');
  v_quote_id := (v_quote->>'quoteId')::uuid;
  if (v_quote->>'replayed')::boolean then raise exception 'FAILED quote: first call reported a replay'; end if;
  if not exists (select 1 from public.application_holds h where h.id = v_quote_id and h.product_type = 'flight'
                 and h.status = 'active' and h.expires_at - h.created_at = interval '15 minutes') then
    raise exception 'FAILED quote hold: expected an active flight hold of 15 minutes';
  end if;
  if (public.app_flight_quote_get(v_owner, v_quote_id)->>'status') <> 'held' then
    raise exception 'FAILED quote status: a new quote must read as held';
  end if;

  -- 2. The same key and body replays the same quote. The same key with a different body is a conflict.
  v_again := public.app_flight_quote_create(v_owner, 'quote-key-0001', v_hash_a, 'fixture_LOS_LHR_economy_2_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy');
  if (v_again->>'quoteId')::uuid <> v_quote_id or not (v_again->>'replayed')::boolean then
    raise exception 'FAILED quote replay: a repeat must return the same quote';
  end if;
  select count(*) into v_count from public.application_holds where user_id = v_owner;
  if v_count <> 1 then raise exception 'FAILED quote replay: a repeat created a second hold (%)', v_count; end if;

  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_quote_create(%L, 'quote-key-0001', %L, 'x', %L, 'NGN', 1, %L, %L, 'economy') $sql$,
      v_owner, v_hash_b, v_offer, v_breakdown, v_mix),
    'GO020', 'idempotency key reused with a different body');

  -- 3. Another customer cannot read or book this quote. Both report not found.
  if public.app_flight_quote_get(v_other, v_quote_id) is not null then
    raise exception 'FAILED ownership: another customer read the quote';
  end if;
  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_create(%L, 'book-key-0001', %L, %L, %L, %L) $sql$,
      v_other, v_hash_b, '00000000-0000-0000-0000-00000000b0b1', v_quote_id, v_passengers),
    'P0002', 'another customer cannot book the quote');

  -- 4. A booking needs one passenger per traveller in the quote.
  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_create(%L, 'book-key-0002', %L, %L, %L, %L) $sql$,
      v_owner, v_hash_b, '00000000-0000-0000-0000-00000000b0b2', v_quote_id,
      '[{"position": 1, "type": "adult", "firstNameSealed": "s1", "lastNameSealed": "s2", "dateOfBirthSealed": "s3"}]'),
    'GO012', 'passenger count must match the quote');

  -- 5. A valid booking is created as quoted, its hold is converted, and its passengers are stored sealed.
  v_booking := public.app_flight_booking_create(v_owner, 'book-key-0003', v_hash_b, '00000000-0000-0000-0000-00000000b0b3',
    v_quote_id, v_passengers);
  v_booking_id := (v_booking->>'bookingId')::uuid;
  if v_booking_id <> '00000000-0000-0000-0000-00000000b0b3' then raise exception 'FAILED booking: wrong id'; end if;
  select booking_status into v_status from public.bookings where id = v_booking_id;
  if v_status <> 'quoted' then raise exception 'FAILED booking status: expected quoted, got %', v_status; end if;
  if not exists (select 1 from public.bookings b where b.id = v_booking_id and b.quoted_at is not null
                 and b.product_type = 'flight' and b.application_hold_id = v_quote_id
                 and b.hold_expires_at = (select expires_at from public.application_holds where id = v_quote_id)) then
    raise exception 'FAILED booking hold link: the booking must carry its hold and the hold expiry';
  end if;
  if (select status from public.application_holds where id = v_quote_id) <> 'converted' then
    raise exception 'FAILED hold conversion: the hold must be converted once a booking exists';
  end if;
  if (select count(*) from public.booking_passengers where booking_id = v_booking_id) <> 2 then
    raise exception 'FAILED passengers: expected two sealed passengers';
  end if;
  if (public.app_flight_quote_get(v_owner, v_quote_id)->>'status') <> 'booked' then
    raise exception 'FAILED quote status: a booked quote must read as booked';
  end if;

  -- 6. Repeats and reuse. The same key replays the booking. A second booking from the same quote is refused.
  v_again := public.app_flight_booking_create(v_owner, 'book-key-0003', v_hash_b, '00000000-0000-0000-0000-00000000b0b9',
    v_quote_id, v_passengers);
  if (v_again->>'bookingId')::uuid <> v_booking_id or not (v_again->>'replayed')::boolean then
    raise exception 'FAILED booking replay: a repeat must return the same booking';
  end if;
  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_create(%L, 'book-key-0004', %L, %L, %L, %L) $sql$,
      v_owner, v_hash_b, '00000000-0000-0000-0000-00000000b0c4', v_quote_id, v_passengers),
    'GO011', 'a quote cannot make two bookings');

  -- 7. Trips: the owner sees the booking, the other customer sees none and cannot open it.
  v_trips := public.app_flight_trips(v_owner);
  if jsonb_array_length(v_trips) <> 1 or (v_trips->0->>'status') <> 'quoted' then
    raise exception 'FAILED trips: the owner should see one quoted booking';
  end if;
  if jsonb_array_length(public.app_flight_trips(v_other)) <> 0 then
    raise exception 'FAILED trip ownership: another customer sees trips';
  end if;
  if public.app_flight_trip(v_other, v_booking_id) is not null then
    raise exception 'FAILED trip ownership: another customer opened a booking';
  end if;

  -- 8. An expired hold cannot be booked, even before the expiry worker has run.
  v_quote := public.app_flight_quote_create(v_owner, 'quote-key-0005', v_hash_a, 'fixture_LOS_LHR_economy_2_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy');
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
   where id = (v_quote->>'quoteId')::uuid;
  set local session_replication_role = origin;
  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_create(%L, 'book-key-0006', %L, %L, %L, %L) $sql$,
      v_owner, v_hash_b, '00000000-0000-0000-0000-00000000b0d6', (v_quote->>'quoteId')::uuid, v_passengers),
    'GO010', 'an expired hold cannot be booked');

  -- 9. Expiry: a quoted booking whose hold has passed becomes expired. A booking still in its window does not.
  v_quote := public.app_flight_quote_create(v_owner, 'quote-key-0007', v_hash_a, 'fixture_LOS_LHR_economy_2_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy');
  v_booking := public.app_flight_booking_create(v_owner, 'book-key-0008', v_hash_b, '00000000-0000-0000-0000-00000000b0e8',
    (v_quote->>'quoteId')::uuid, v_passengers);
  set local session_replication_role = replica;
  update public.bookings set hold_expires_at = now() - interval '1 minute' where id = '00000000-0000-0000-0000-00000000b0e8';
  set local session_replication_role = origin;

  if (public.app_flight_expire(100)->>'bookingsExpired')::integer <> 1 then
    raise exception 'FAILED expiry: exactly one overdue quoted booking must expire';
  end if;
  if (select booking_status from public.bookings where id = '00000000-0000-0000-0000-00000000b0e8') <> 'expired' then
    raise exception 'FAILED expiry status: the overdue booking must read expired';
  end if;
  if (select booking_status from public.bookings where id = v_booking_id) <> 'quoted' then
    raise exception 'FAILED expiry: an in-window booking was expired early';
  end if;
  if (public.app_flight_expire(100)->>'bookingsExpired')::integer <> 0 then
    raise exception 'FAILED expiry idempotency: a second run expired more bookings';
  end if;

  -- 10. History is append-only: passengers and idempotency records cannot be changed or removed.
  perform pg_temp.expect_error(
    format($sql$ update public.booking_passengers set first_name_sealed = 'x' where booking_id = %L $sql$, v_booking_id),
    '23514', 'passengers are append-only');
  perform pg_temp.expect_error(
    format($sql$ delete from public.flight_idempotency where user_id = %L $sql$, v_owner),
    '23514', 'idempotency records are append-only');
end;
$$;

rollback;
