-- Customer cancellation of an unpaid flight booking. Runs in one transaction and rolls back. Expects every migration
-- applied, including 20261217000000_flight_booking_cancel.sql. Each failed check raises an exception. Times are moved
-- with triggers off (a superuser runs this, as in flight_bookings.sql).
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
  ('00000000-0000-0000-0000-0000000016c1'),
  ('00000000-0000-0000-0000-0000000016c2');
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000016c1'),
  ('00000000-0000-0000-0000-0000000016c2')
on conflict do nothing;

do $$
declare
  v_owner constant uuid := '00000000-0000-0000-0000-0000000016c1';
  v_other constant uuid := '00000000-0000-0000-0000-0000000016c2';
  v_mix constant jsonb := '{"adults": 1, "children": 0, "infants": 0}';
  v_offer constant jsonb := '{"id": "fixture_LOS_LHR_economy_1_ow", "product": {"tripType": "one_way"}}';
  v_breakdown constant jsonb := '{"fare": "NGN 1,000,000.00", "total": "NGN 1,000,000.00"}';
  v_passengers constant jsonb := '[{"position": 1, "type": "adult", "firstNameSealed": "s1", "lastNameSealed": "s2", "dateOfBirthSealed": "s3"}]';
  v_quote_a uuid; v_booking_a uuid := '00000000-0000-0000-0000-0000000cca01';
  v_quote_b uuid; v_booking_b uuid := '00000000-0000-0000-0000-0000000ccb01';
  v_quote_c uuid; v_booking_c uuid := '00000000-0000-0000-0000-0000000ccc01';
  v_result jsonb;
  v_status text;
  v_hold_status text;
  v_count integer;
begin
  -- A. A held booking owned by the customer.
  v_quote_a := (public.app_flight_quote_create(v_owner, 'cancel-quote-a', repeat('1', 64), 'fixture_LOS_LHR_economy_1_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy')->>'quoteId')::uuid;
  perform public.app_flight_booking_create(v_owner, 'cancel-book-a', repeat('2', 64), v_booking_a, v_quote_a, v_passengers);

  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_cancel(%L, %L) $sql$, v_other, v_booking_a),
    'P0002', 'another customer cannot cancel the booking');
  select booking_status into v_status from public.bookings where id = v_booking_a;
  if v_status <> 'quoted' then raise exception 'FAILED ownership: a refused cancel changed the booking to %', v_status; end if;

  v_result := public.app_flight_booking_cancel(v_owner, v_booking_a);
  if not (v_result->>'changed')::boolean or v_result->>'status' <> 'cancelled' then
    raise exception 'FAILED cancel: unexpected result %', v_result;
  end if;
  select booking_status into v_status from public.bookings where id = v_booking_a;
  select status into v_hold_status from public.application_holds where id = v_quote_a;
  if v_status <> 'cancelled' then raise exception 'FAILED cancel: booking is %', v_status; end if;
  if v_hold_status <> 'converted' then raise exception 'FAILED cancel: hold is % (expected converted, as booking creation left it)', v_hold_status; end if;

  v_result := public.app_flight_booking_cancel(v_owner, v_booking_a);
  if (v_result->>'changed')::boolean then raise exception 'FAILED replay: a second cancel reported a change'; end if;

  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_create(%L, 'cancel-book-a2', %L, %L, %L, %L) $sql$,
      v_owner, repeat('3', 64), '00000000-0000-0000-0000-0000000cca02', v_quote_a, v_passengers),
    'GO011', 'a cancelled quote cannot be booked again');

  if (public.app_flight_trip(v_owner, v_booking_a)->>'status') <> 'cancelled' then
    raise exception 'FAILED trip: the trip does not show cancelled';
  end if;

  -- B. The hold has lapsed but the expiry sweep has not run. Cancelling is still allowed; the converted hold is untouched.
  v_quote_b := (public.app_flight_quote_create(v_owner, 'cancel-quote-b', repeat('4', 64), 'fixture_LOS_LHR_economy_1_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy')->>'quoteId')::uuid;
  perform public.app_flight_booking_create(v_owner, 'cancel-book-b', repeat('5', 64), v_booking_b, v_quote_b, v_passengers);
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
   where id = v_quote_b;
  update public.bookings set hold_expires_at = now() - interval '1 minute' where id = v_booking_b;
  set local session_replication_role = origin;

  v_result := public.app_flight_booking_cancel(v_owner, v_booking_b);
  if not (v_result->>'changed')::boolean then raise exception 'FAILED lapsed hold: cancel was refused'; end if;
  select status into v_hold_status from public.application_holds where id = v_quote_b;
  if v_hold_status <> 'converted' then raise exception 'FAILED lapsed hold: cancel changed the hold to %', v_hold_status; end if;

  -- C. The hold has lapsed and the sweep has expired the booking. Nothing can cancel an expired booking.
  v_quote_c := (public.app_flight_quote_create(v_owner, 'cancel-quote-c', repeat('6', 64), 'fixture_LOS_LHR_economy_1_ow',
    v_offer, 'NGN', 100000000, v_breakdown, v_mix, 'economy')->>'quoteId')::uuid;
  perform public.app_flight_booking_create(v_owner, 'cancel-book-c', repeat('7', 64), v_booking_c, v_quote_c, v_passengers);
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
   where id = v_quote_c;
  update public.bookings set hold_expires_at = now() - interval '1 minute' where id = v_booking_c;
  set local session_replication_role = origin;
  perform public.app_flight_expire(100);
  select booking_status into v_status from public.bookings where id = v_booking_c;
  if v_status <> 'expired' then raise exception 'FAILED sweep: expected expired, got %', v_status; end if;
  perform pg_temp.expect_error(
    format($sql$ select public.app_flight_booking_cancel(%L, %L) $sql$, v_owner, v_booking_c),
    'GO030', 'an expired booking cannot be cancelled');

  -- The sweep leaves the cancelled booking alone.
  select booking_status into v_status from public.bookings where id = v_booking_a;
  if v_status <> 'cancelled' then raise exception 'FAILED sweep: the sweep changed a cancelled booking to %', v_status; end if;

  -- Only the flight booking's own quoted -> cancelled edge was added to the lifecycle.
  if not public.booking_transition_allowed('quoted', 'cancelled') then raise exception 'FAILED lifecycle: quoted -> cancelled not allowed'; end if;
  if public.booking_transition_allowed('authorised', 'cancelled') then raise exception 'FAILED lifecycle: authorised -> cancelled became allowed'; end if;
  raise notice 'flight booking cancellation checks passed';
end;
$$;

rollback;
