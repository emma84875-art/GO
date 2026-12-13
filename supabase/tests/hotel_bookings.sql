-- Hotel quotes, reservations, bookings, cancellation and expiry. Runs in one transaction and rolls back. Expects every
-- migration applied, including 20261217000200_hotel_bookings.sql. Each failed check raises an exception. Times are moved
-- with triggers off (replica role), as in application_holds.sql and flight_booking_cancel.sql.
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
  ('00000000-0000-0000-0000-0000000018a1'),
  ('00000000-0000-0000-0000-0000000018a2');
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000018a1'),
  ('00000000-0000-0000-0000-0000000018a2')
on conflict do nothing;

do $$
declare
  v_owner constant uuid := '00000000-0000-0000-0000-0000000018a1';
  v_other constant uuid := '00000000-0000-0000-0000-0000000018a2';
  v_property constant text := 'fixture_lagos_marina';
  v_room constant text := 'standard_double';
  v_child constant jsonb := '[]';
  v_breakdown constant jsonb := '{"lines": [{"label": "Standard double, 2 nights", "amountMinor": 17000000}]}';
  v_offer constant jsonb := '{"source": {"name": "fixture", "mode": "mock"}, "offer": {"id": "fixture_test"}}';
  v_names constant text := 'sealed-first';
  v_last constant text := 'sealed-last';
  v_quote_a uuid; v_booking_a uuid := '00000000-0000-0000-0000-0000000aa001';
  v_quote_b uuid; v_booking_b uuid := '00000000-0000-0000-0000-0000000bb001';
  v_quote_c uuid;
  v_result jsonb;
  v_hold_b uuid;
  v_status text;
  v_count integer;
begin
  -- A. Inventory: three standard doubles in Lagos, two London rooms, and the fixture rule.
  assert public.app_hotel_availability(v_property, v_room, '2027-03-01', '2027-03-03') = 3, 'A1: empty inventory';
  assert public.app_hotel_availability('fixture_london_river', 'classic_double', '2027-03-01', '2027-03-03') = 2, 'A2: london inventory';
  perform pg_temp.expect_error(
    $sql$ insert into public.hotel_room_inventory (property_id, room_type_id, capacity_rooms, is_fixture)
          values ('live_hotel', 'live_room', 5, false) $sql$, '23514', 'A3: live inventory is refused');
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_availability('fixture_lagos_marina', 'standard_double', '2027-03-03', '2027-03-03') $sql$,
    '22023', 'A4: zero-night stay is refused');

  -- B. A quote for two rooms holds two rooms on each of its two nights.
  v_result := public.app_hotel_quote_create(v_owner, 'hotel-quote-a-key', repeat('a', 64), 'offer-a', v_offer,
    v_property, v_room, '2027-03-01', '2027-03-03', 2, 2, v_child, 'NGN', 34000000, v_breakdown);
  v_quote_a := (v_result->>'quoteId')::uuid;
  assert (v_result->>'replayed')::boolean = false, 'B1: first quote is new';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-01', '2027-03-03') = 1, 'B2: two rooms held on both nights';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-02', '2027-03-04') = 1, 'B3: overlap on the second night';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-03', '2027-03-05') = 3, 'B4: nights after check-out are free';

  -- C. Overlapping stays share the rooms: one room left cannot take two rooms, and the refusal is GO040.
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_quote_create('00000000-0000-0000-0000-0000000018a2', 'hotel-quote-c-key', repeat('c', 64),
          'offer-c', '{}', 'fixture_lagos_marina', 'standard_double', '2027-03-02', '2027-03-04', 2, 1, '[]',
          'NGN', 1, '{}') $sql$, 'GO040', 'C1: two rooms when one is free');
  -- A single room is still free on the overlapping stay.
  v_quote_c := ((public.app_hotel_quote_create('00000000-0000-0000-0000-0000000018a2', 'hotel-quote-c2-key', repeat('d', 64),
    'offer-c2', '{}', 'fixture_lagos_marina', 'standard_double', '2027-03-02', '2027-03-04', 1, 1, '[]',
    'NGN', 1, '{}')->>'quoteId'))::uuid;
  assert public.app_hotel_availability(v_property, v_room, '2027-03-02', '2027-03-03') = 0, 'C2: every room taken on the shared night';
  -- That quote (other customer) is theirs: the owner cannot read it.
  assert public.app_hotel_quote_get(v_owner, v_quote_c) is null, 'C3: another customer cannot read a quote';
  assert (public.app_hotel_quote_get(v_other, v_quote_c)->>'status') = 'held', 'C4: owner reads a held quote';

  -- D. Replay returns the same quote and changes nothing; a reused key with another body is a conflict.
  v_result := public.app_hotel_quote_create(v_owner, 'hotel-quote-a-key', repeat('a', 64), 'offer-a', v_offer,
    v_property, v_room, '2027-03-01', '2027-03-03', 2, 2, v_child, 'NGN', 34000000, v_breakdown);
  assert (v_result->>'replayed')::boolean = true and (v_result->>'quoteId')::uuid = v_quote_a, 'D1: replay';
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_quote_create('00000000-0000-0000-0000-0000000018a1', 'hotel-quote-a-key', repeat('e', 64), 'offer-a', '{}',
          'fixture_lagos_marina', 'standard_double', '2027-03-01', '2027-03-03', 1, 1, '[]', 'NGN', 1, '{}') $sql$,
    'GO020', 'D2: key reused with another body');

  -- E. Booking converts the hold. The lead guest is stored sealed, and the stay stays held.
  v_result := public.app_hotel_booking_create(v_owner, 'hotel-book-a-key', repeat('f', 64), v_booking_a, v_quote_a, v_names, v_last);
  assert (v_result->>'bookingId')::uuid = v_booking_a and (v_result->>'replayed')::boolean = false, 'E1: booking created';
  select booking_status into v_status from public.bookings where id = v_booking_a;
  assert v_status = 'quoted', 'E2: booking is quoted';
  assert (select product_type from public.bookings where id = v_booking_a) = 'hotel', 'E3: product type is hotel';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-01', '2027-03-02') = 1, 'E4: a held booking keeps its rooms';
  assert (public.app_hotel_trip(v_owner, v_booking_a)->'guest'->>'firstNameSealed') = v_names, 'E5: guest is stored sealed';
  assert (public.app_hotel_trip(v_owner, v_booking_a)->>'productType') = 'hotel', 'E6: trip is a hotel trip';
  assert public.app_hotel_trip(v_other, v_booking_a) is null, 'E7: another customer cannot read the trip';
  assert jsonb_array_length(public.app_hotel_trips(v_owner)) = 1, 'E8: trips list holds the hotel booking';
  assert jsonb_array_length(public.app_hotel_trips(v_other)) = 0, 'E9: trips are per customer';
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_booking_create('00000000-0000-0000-0000-0000000018a1', 'hotel-book-a2-key', repeat('0', 64), gen_random_uuid(),
          '00000000-0000-0000-0000-0000000aa999', 'sealed-first', 'sealed-last') $sql$, 'P0002', 'E10: unknown quote');

  -- F. A quote is used once. A replayed booking key returns the same booking.
  v_result := public.app_hotel_booking_create(v_owner, 'hotel-book-a-key', repeat('f', 64), v_booking_a, v_quote_a, v_names, v_last);
  assert (v_result->>'replayed')::boolean = true, 'F1: booking replay';
  perform pg_temp.expect_error(
    format($sql$ select public.app_hotel_booking_create('00000000-0000-0000-0000-0000000018a1', 'hotel-book-f2-key', repeat('1', 64), gen_random_uuid(),
          %L, 'sealed-first', 'sealed-last') $sql$, v_quote_a), 'GO011', 'F2: quote reused');

  -- G. Cancelling releases the rooms. Cancelling again changes nothing. Another customer cannot cancel.
  perform pg_temp.expect_error(
    format($sql$ select public.app_hotel_booking_cancel('00000000-0000-0000-0000-0000000018a2', %L) $sql$, v_booking_a), 'P0002', 'G1: not the owner');
  v_result := public.app_hotel_booking_cancel(v_owner, v_booking_a);
  assert (v_result->>'changed')::boolean = true, 'G2: first cancel changes the booking';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-01', '2027-03-03') = 2, 'G3: cancelled rooms are free again; the other single room still counts';
  v_result := public.app_hotel_booking_cancel(v_owner, v_booking_a);
  assert (v_result->>'changed')::boolean = false, 'G4: second cancel changes nothing';

  -- H. A hold that ended before booking refuses with GO010 and creates no booking.
  v_result := public.app_hotel_quote_create(v_owner, 'hotel-quote-h-key', repeat('2', 64), 'offer-h', v_offer,
    v_property, v_room, '2027-03-05', '2027-03-06', 1, 2, v_child, 'NGN', 17000000, v_breakdown);
  v_hold_b := (v_result->>'quoteId')::uuid;
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
   where id = v_hold_b;
  set local session_replication_role = origin;
  assert (public.app_hotel_quote_get(v_owner, v_hold_b)->>'status') = 'expired', 'H1: lapsed quote reads as expired';
  assert public.app_hotel_availability(v_property, v_room, '2027-03-05', '2027-03-06') = 3, 'H2: a lapsed hold frees its room';
  perform pg_temp.expect_error(
    format($sql$ select public.app_hotel_booking_create('00000000-0000-0000-0000-0000000018a1', 'hotel-book-h-key', repeat('3', 64), gen_random_uuid(),
          %L, 'sealed-first', 'sealed-last') $sql$, v_hold_b), 'GO010', 'H3: booking after the hold ended');

  -- I. A quoted booking whose hold has passed expires, frees its rooms and cannot be cancelled afterwards.
  v_result := public.app_hotel_quote_create(v_owner, 'hotel-quote-i-key', repeat('4', 64), 'offer-i', v_offer,
    v_property, v_room, '2027-03-07', '2027-03-08', 1, 2, v_child, 'NGN', 17000000, v_breakdown);
  v_quote_b := (v_result->>'quoteId')::uuid;
  perform public.app_hotel_booking_create(v_owner, 'hotel-book-i-key', repeat('5', 64), v_booking_b, v_quote_b, v_names, v_last);
  assert public.app_hotel_availability(v_property, v_room, '2027-03-07', '2027-03-08') = 2, 'I1: booked room held';
  set local session_replication_role = replica;
  update public.bookings set hold_expires_at = now() - interval '1 minute' where id = v_booking_b;
  set local session_replication_role = origin;
  assert public.app_hotel_availability(v_property, v_room, '2027-03-07', '2027-03-08') = 3, 'I2: a lapsed booking frees its room';
  assert (public.app_hotel_expire(100)->>'bookingsExpired')::integer >= 1, 'I3: expiry marks the lapsed booking';
  select booking_status into v_status from public.bookings where id = v_booking_b;
  assert v_status = 'expired', 'I4: booking is expired';
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_booking_cancel('00000000-0000-0000-0000-0000000018a1', '00000000-0000-0000-0000-0000000bb001') $sql$, 'GO030', 'I5: expired booking cannot be cancelled');

  -- J. Append-only and fixed records.
  perform pg_temp.expect_error(
    $sql$ update public.hotel_reservations set rooms = 2 $sql$, '23514', 'J1: reservations are append-only');
  perform pg_temp.expect_error(
    $sql$ delete from public.hotel_quotes $sql$, '23514', 'J2: quotes are not deleted');
  perform pg_temp.expect_error(
    $sql$ update public.hotel_booking_guests set first_name_sealed = 'changed' $sql$, '23514', 'J3: guests are fixed');
  perform pg_temp.expect_error(
    $sql$ update public.hotel_room_inventory set capacity_rooms = 99 $sql$, '23514', 'J4: inventory is fixed');

  -- K. Parameter checks: rooms must be 1 to 4 and the stay 1 to 28 nights.
  perform pg_temp.expect_error(
    $sql$ select public.app_hotel_quote_create('00000000-0000-0000-0000-0000000018a2', 'hotel-quote-k-key', repeat('6', 64),
          'offer-k', '{}', 'fixture_lagos_marina', 'standard_double', '2027-03-01', '2027-03-02', 5, 1, '[]', 'NGN', 1, '{}') $sql$,
    '22023', 'K1: five rooms refused');

  -- Reservations are per room type: London is untouched by Lagos bookings.
  assert public.app_hotel_availability('fixture_london_river', 'classic_double', '2027-03-01', '2027-03-03') = 2, 'K2: other property untouched';

  select count(*) into v_count from public.hotel_reservations;
  assert v_count > 0, 'K3: reservations were recorded';
  raise notice 'hotel booking checks passed';
end;
$$;

rollback;
