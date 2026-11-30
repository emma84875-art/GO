-- Phase 19.3 durable fulfilment and refund checks. Runs in one transaction and rolls back. Expects every migration
-- applied, including 20261201000000_fulfilment_authority.sql. Each failed check raises an exception.
-- Passenger and ticket rows below are fixture data for the database checks only. They are not live passenger data.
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

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000019c1');
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000019c1') on conflict do nothing;
insert into public.bookings (id, user_id, display_currency, display_amount_minor)
  values ('00000000-0000-0000-0000-0000000019c2', '00000000-0000-0000-0000-0000000019c1', 'NGN', 150000);
insert into public.bookings (id, user_id, display_currency, display_amount_minor)
  values ('00000000-0000-0000-0000-0000000019c3', '00000000-0000-0000-0000-0000000019c1', 'NGN', 150000);
insert into public.bookings (id, user_id, display_currency, display_amount_minor)
  values ('00000000-0000-0000-0000-0000000019c4', '00000000-0000-0000-0000-0000000019c1', 'NGN', 150000);
update public.bookings set booking_status = 'quoted', quoted_at = now()
  where id in ('00000000-0000-0000-0000-0000000019c2', '00000000-0000-0000-0000-0000000019c3', '00000000-0000-0000-0000-0000000019c4');

-- A. Terms are written once. A second, different offer is refused by the guard.
do $$
begin
  perform public.app_booking_set_terms('00000000-0000-0000-0000-0000000019c3', '{"id":"offer-1"}'::jsonb, now() + interval '1 hour', 'fixture');
  if (select offer_snapshot ->> 'id' from public.bookings where id = '00000000-0000-0000-0000-0000000019c3') <> 'offer-1' then
    raise exception 'FAILED A1: the offer must be stored';
  end if;
end $$;
select pg_temp.expect_error($sql$
  select public.app_booking_set_terms('00000000-0000-0000-0000-0000000019c3', '{"id":"offer-2"}'::jsonb, now() + interval '1 hour', 'fixture')
$sql$, '23514', 'A2 offer cannot change once recorded');

-- B. Transitions go through the 19.1 rules and write history.
do $$
begin
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c3', 'authorised', 'hold_confirmed', 'fixture', now()) <> 'authorised' then
    raise exception 'FAILED B1: quoted to authorised must apply';
  end if;
  if (select authorised_at is null from public.bookings where id = '00000000-0000-0000-0000-0000000019c3') then
    raise exception 'FAILED B2: authorised_at must be set by the transition';
  end if;
end $$;
select pg_temp.expect_error($sql$
  select public.app_booking_transition('00000000-0000-0000-0000-0000000019c3', 'confirmed', 'illegal', 'fixture', now())
$sql$, '23514', 'B3 an illegal transition is refused');

-- C. A repeated transition to the current status changes nothing and writes no history row.
do $$
declare
  v_before bigint;
begin
  select count(*) into v_before from public.booking_status_history where booking_id = '00000000-0000-0000-0000-0000000019c3';
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c3', 'authorised', 'hold_confirmed_again', 'fixture', now()) <> 'authorised' then
    raise exception 'FAILED C1: a repeat must return the current status';
  end if;
  if (select count(*) from public.booking_status_history where booking_id = '00000000-0000-0000-0000-0000000019c3') <> v_before then
    raise exception 'FAILED C2: a repeat must not write history';
  end if;
end $$;

-- D. The supplier order is recorded once. A different order is refused; the same order again is allowed.
do $$
begin
  perform public.app_booking_record_order('00000000-0000-0000-0000-0000000019c3', 'ORD-1', 'REF-1',
    '[{"passengerIndex":0,"issued":true}]'::jsonb);
  perform public.app_booking_record_order('00000000-0000-0000-0000-0000000019c3', 'ORD-1', 'REF-1',
    '[{"passengerIndex":0,"issued":true}]'::jsonb);
end $$;
select pg_temp.expect_error($sql$
  select public.app_booking_record_order('00000000-0000-0000-0000-0000000019c3', 'ORD-2', 'REF-2', '[]'::jsonb)
$sql$, '23514', 'D1 a different supplier order is refused');
select pg_temp.expect_error($sql$
  update public.bookings set supplier_order_id = 'ORD-9' where id = '00000000-0000-0000-0000-0000000019c3'
$sql$, '23514', 'D2 the order id cannot change by a direct update');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '{"not":"an array"}'::jsonb)
$sql$, '23514', 'D3 coverage must be an array');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3',
    '[{"passengerIndex":0,"ticketNumber":"T-1"}]'::jsonb)
$sql$, '23514', 'D4 a ticket number is refused in coverage');
select pg_temp.expect_error($sql$
  select public.app_booking_record_order('00000000-0000-0000-0000-0000000019c3', 'ORD-1', 'REF-1',
    '[{"passengerIndex":0,"ticket_number_ciphertext":"v1.x"}]'::jsonb)
$sql$, '23514', 'D5 an encrypted ticket field is refused in coverage');
select pg_temp.expect_error($sql$
  update public.bookings set supplier_ticket_coverage = '[{"passengerIndex":0,"number":"123"}]'::jsonb
    where id = '00000000-0000-0000-0000-0000000019c3'
$sql$, '23514', 'D6 the table check refuses a ticket number written directly');

-- E. The partner order transition sets the partner, and history records each move.
do $$
begin
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c3', 'partner_ordered', 'order_created', 'fixture', now()) <> 'partner_ordered' then
    raise exception 'FAILED E1: authorised to partner_ordered must apply';
  end if;
  if (select ticketing_partner from public.bookings where id = '00000000-0000-0000-0000-0000000019c3') <> 'fixture' then
    raise exception 'FAILED E2: the ticketing partner must be set';
  end if;
  if (select count(*) from public.booking_status_history where booking_id = '00000000-0000-0000-0000-0000000019c3') <> 2 then
    raise exception 'FAILED E3: two transitions must be in history';
  end if;
end $$;

-- F. History is append-only and cannot be truncated.
select pg_temp.expect_error($sql$
  update public.booking_status_history set event = 'rewritten'
$sql$, '23514', 'F1 history cannot be updated');
select pg_temp.expect_error($sql$
  delete from public.booking_status_history
$sql$, '23514', 'F2 history cannot be deleted');
select pg_temp.expect_error($sql$
  truncate public.booking_status_history
$sql$, '23514', 'F3 history cannot be truncated');

-- G. The load function returns the durable state and no passenger data.
do $$
declare
  v_row jsonb;
begin
  v_row := public.app_booking_load('00000000-0000-0000-0000-0000000019c3');
  if v_row ->> 'status' <> 'partner_ordered' then raise exception 'FAILED G1: status must be partner_ordered'; end if;
  if v_row ->> 'order_id' <> 'ORD-1' or v_row ->> 'booking_reference' <> 'REF-1' then
    raise exception 'FAILED G2: the order id and booking reference must be durable';
  end if;
  if jsonb_array_length(v_row -> 'ticket_coverage') <> 1 then raise exception 'FAILED G3: the ticket coverage must be durable'; end if;
  if v_row ? 'passengers' or v_row ? 'documents' or v_row::text like '%ticketNumber%' then
    raise exception 'FAILED G4: no passenger data or ticket number in the load';
  end if;
  if public.app_booking_load('00000000-0000-0000-0000-0000000019f9') is not null then
    raise exception 'FAILED G5: an unknown booking loads as null';
  end if;
end $$;

-- H. Payment path on booking 19c2: start, bind, authorise, capture request, capture confirmation.
do $$
declare
  v_pay uuid;
begin
  perform public.app_booking_set_terms('00000000-0000-0000-0000-0000000019c2', '{"id":"offer-A"}'::jsonb, now() + interval '1 hour', 'fixture');
  v_pay := public.app_payment_start('00000000-0000-0000-0000-0000000019c2', 'fixture', 'booking:c2:payment_start:1',
    150000, 'NGN', now() + interval '30 minutes');
  perform public.app_payment_bind_reference(v_pay, 'fixture-ref-A');
  if public.apply_payment_provider_event('fixture', 'evt-A1', 'authorised', 'fixture-ref-A', 'authorised', 150000, 'NGN',
       now(), 'provider_lookup', repeat('a', 64)) <> 'applied' then
    raise exception 'FAILED H1: the authorisation must apply';
  end if;
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'authorised', 'hold_confirmed', 'fixture', now()) <> 'authorised' then
    raise exception 'FAILED H2: the booking must be authorised';
  end if;
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'partner_ordered', 'order_created', 'fixture', now()) <> 'partner_ordered' then
    raise exception 'FAILED H3: the booking must be partner_ordered';
  end if;
  perform public.app_booking_record_order('00000000-0000-0000-0000-0000000019c2', 'ORD-A', 'REF-A', '[{"passengerIndex":0,"issued":true}]'::jsonb);
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'tickets_issued', 'tickets_issued', 'fixture', now()) <> 'tickets_issued' then
    raise exception 'FAILED H4: the booking must reach tickets_issued';
  end if;
end $$;

-- I. Capture needs independently verified tickets. Fixture passenger and ticket rows let the verified path run here.
select pg_temp.expect_error($sql$
  select public.request_payment_capture((select id from public.payments where reference = 'booking:c2:payment_start:1'), 'capture-early')
$sql$, '23514', 'I1 capture is refused before verification');

do $$
declare
  v_pax uuid;
begin
  insert into public.passengers (booking_id, first_name, last_name, date_of_birth, nationality)
    values ('00000000-0000-0000-0000-0000000019c2', 'Fixture', 'Passenger', '1990-01-01', 'NG')
    returning id into v_pax;
  insert into public.tickets (booking_id, passenger_id, ticket_number_ciphertext, ticket_number_key_id, ticket_number_hash, verified_at)
    values ('00000000-0000-0000-0000-0000000019c2', v_pax, 'v1.fixture-ciphertext', 'fixture-key',
            encode(sha256('phase-19-3-fixture-ticket-19c2'::bytea), 'hex'), now());
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'verified', 'tickets_verified', 'fixture', now()) <> 'verified' then
    raise exception 'FAILED I2: the booking must verify when every ticket is verified';
  end if;
end $$;

do $$
declare
  v_pay uuid := (select id from public.payments where reference = 'booking:c2:payment_start:1');
begin
  perform public.request_payment_capture(v_pay, 'capture-test');
  if (select status from public.payments where id = v_pay) <> 'capture_requested' then
    raise exception 'FAILED I3: the capture request must move the payment to capture_requested';
  end if;
  if public.apply_payment_provider_event('fixture', 'evt-A2', 'captured', 'fixture-ref-A', 'captured', 150000, 'NGN',
       now(), 'provider_lookup', repeat('b', 64)) <> 'applied' then
    raise exception 'FAILED I4: the capture confirmation must apply';
  end if;
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'captured', 'payment_captured', 'fixture', now()) <> 'captured' then
    raise exception 'FAILED I5: the booking must be captured after the payment';
  end if;
end $$;

-- J. Cancellation. A refund is requested only for a cancelled booking, and only for a captured payment.
select pg_temp.expect_error($sql$
  select public.app_payment_request_refund((select id from public.payments where reference = 'booking:c2:payment_start:1'), 'refund-early')
$sql$, '23514', 'J1 a refund is refused while the booking is not cancelled');

do $$
begin
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'cancellation_pending', 'cancel_requested', 'fixture', now()) <> 'cancellation_pending' then
    raise exception 'FAILED J2: cancellation must be requested';
  end if;
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'cancelled', 'supplier_cancelled', 'fixture', now()) <> 'cancelled' then
    raise exception 'FAILED J3: the supplier cancellation must be recorded';
  end if;
end $$;

-- K. Refund request, then confirmation. A confirmation must match the captured amount and come from a provider lookup.
do $$
declare
  v_pay uuid := (select id from public.payments where reference = 'booking:c2:payment_start:1');
begin
  perform public.app_payment_request_refund(v_pay, 'refund-test');
  perform public.app_payment_request_refund(v_pay, 'refund-test');
  if (select status from public.payments where id = v_pay) <> 'refund_pending' then
    raise exception 'FAILED K1: the refund request must move the payment to refund_pending';
  end if;
end $$;
select pg_temp.expect_error($sql$
  select public.app_payment_confirm_refund((select id from public.payments where reference = 'booking:c2:payment_start:1'),
    149999, 'NGN', 'provider_lookup', 'refund-test')
$sql$, '23514', 'K2 a refund confirmation for a different amount is refused');
select pg_temp.expect_error($sql$
  select public.app_payment_confirm_refund((select id from public.payments where reference = 'booking:c2:payment_start:1'),
    150000, 'NGN', 'none', 'refund-test')
$sql$, '23514', 'K3 a refund confirmation without a provider lookup is refused');

do $$
declare
  v_pay uuid := (select id from public.payments where reference = 'booking:c2:payment_start:1');
begin
  if public.app_payment_confirm_refund(v_pay, 150000, 'NGN', 'provider_lookup', 'refund-test') <> 'applied' then
    raise exception 'FAILED K4: a matching refund confirmation must apply';
  end if;
  if (select status || ':' || refunded_minor from public.payments where id = v_pay) <> 'refunded:150000' then
    raise exception 'FAILED K5: the payment must be refunded for the captured amount';
  end if;
  if public.app_payment_confirm_refund(v_pay, 150000, 'NGN', 'provider_lookup', 'refund-test') <> 'no_change' then
    raise exception 'FAILED K6: a repeated confirmation must change nothing';
  end if;
  if public.app_booking_transition('00000000-0000-0000-0000-0000000019c2', 'refunded', 'refund_completed', 'fixture', now()) <> 'refunded' then
    raise exception 'FAILED K7: the booking must reach refunded';
  end if;
end $$;

-- L. Release. An authorised payment can be released by a verified provider event, and nothing is captured.
do $$
declare
  v_pay uuid;
begin
  perform public.app_booking_set_terms('00000000-0000-0000-0000-0000000019c4', '{"id":"offer-D"}'::jsonb, now() + interval '1 hour', 'fixture');
  v_pay := public.app_payment_start('00000000-0000-0000-0000-0000000019c4', 'fixture', 'booking:c4:payment_start:1',
    150000, 'NGN', now() + interval '30 minutes');
  perform public.app_payment_bind_reference(v_pay, 'fixture-ref-D');
  perform public.apply_payment_provider_event('fixture', 'evt-D1', 'authorised', 'fixture-ref-D', 'authorised', 150000, 'NGN',
    now(), 'provider_lookup', repeat('c', 64));
  if public.apply_payment_provider_event('fixture', 'evt-D2', 'released', 'fixture-ref-D', 'released', 150000, 'NGN',
       now(), 'provider_lookup', repeat('d', 64)) <> 'applied' then
    raise exception 'FAILED L1: a verified release must apply';
  end if;
  if (select status || ':' || captured_minor from public.payments where id = v_pay) <> 'released:0' then
    raise exception 'FAILED L2: a released payment captures nothing';
  end if;
end $$;

-- M. The refund authority cannot be used to change a payment outside its one move.
select pg_temp.expect_error($sql$
  select public.app_payment_request_refund((select id from public.payments where reference = 'booking:c4:payment_start:1'), 'refund-released')
$sql$, '23514', 'M1 a released payment cannot be refunded');

-- N. Booking rows change only through the transition function. Checked against the actual grants, as the service role.
insert into public.bookings (id, user_id, display_currency, display_amount_minor)
  values ('00000000-0000-0000-0000-0000000019c5', '00000000-0000-0000-0000-0000000019c1', 'NGN', 150000);
update public.bookings set booking_status = 'quoted', quoted_at = now() where id = '00000000-0000-0000-0000-0000000019c5';

do $$
begin
  if has_table_privilege('service_role', 'public.bookings', 'UPDATE') then
    raise exception 'FAILED N1: service_role must have no table-level UPDATE on bookings';
  end if;
  if has_column_privilege('service_role', 'public.bookings', 'booking_status', 'UPDATE') then
    raise exception 'FAILED N2: service_role must not update booking_status directly';
  end if;
  if has_table_privilege('authenticated', 'public.bookings', 'UPDATE') or has_table_privilege('anon', 'public.bookings', 'UPDATE') then
    raise exception 'FAILED N3: anon and authenticated must have no UPDATE on bookings';
  end if;
end $$;

-- N4. As the service role, direct updates are refused with insufficient_privilege and change nothing.
do $$
declare
  v_refused integer := 0;
begin
  execute 'set local role service_role';
  begin
    update public.bookings set booking_status = 'failed' where id = '00000000-0000-0000-0000-0000000019c5';
  exception when insufficient_privilege then v_refused := v_refused + 1;
  end;
  begin
    update public.bookings set updated_at = now() where id = '00000000-0000-0000-0000-0000000019c5';
  exception when insufficient_privilege then v_refused := v_refused + 1;
  end;
  begin
    update public.bookings set supplier_ticket_coverage = '[]'::jsonb where id = '00000000-0000-0000-0000-0000000019c5';
  exception when insufficient_privilege then v_refused := v_refused + 1;
  end;
  execute 'reset role';
  if v_refused <> 3 then
    raise exception 'FAILED N4: expected 3 refused direct updates as service_role, got %', v_refused;
  end if;
  if (select booking_status from public.bookings where id = '00000000-0000-0000-0000-0000000019c5') <> 'quoted' then
    raise exception 'FAILED N5: a refused direct update must change nothing';
  end if;
end $$;

-- N6. As the service role, the transition function still works and writes one history row.
do $$
declare
  v_before bigint;
  v_result text;
begin
  select count(*) into v_before from public.booking_status_history where booking_id = '00000000-0000-0000-0000-0000000019c5';
  execute 'set local role service_role';
  v_result := public.app_booking_transition('00000000-0000-0000-0000-0000000019c5', 'expired', 'hold_lapsed_before_order', 'fixture', now());
  execute 'reset role';
  if v_result <> 'expired' then raise exception 'FAILED N6: the transition function must apply as the service role'; end if;
  if (select count(*) from public.booking_status_history where booking_id = '00000000-0000-0000-0000-0000000019c5') <> v_before + 1 then
    raise exception 'FAILED N7: the transition must write exactly one history row';
  end if;
end $$;

-- O. Ticket coverage accepts only { passengerIndex: non-negative integer, issued: true }. Each value below is refused,
-- including the bypasses found in review: a ticket number inside passengerIndex, and inside issued.
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":"FX-000123","issued":true}]'::jsonb)
$sql$, '23514', 'O1 a ticket number in passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":"FX-000123"}]'::jsonb)
$sql$, '23514', 'O2 a ticket number in issued is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":"0","issued":true}]'::jsonb)
$sql$, '23514', 'O3 a string passengerIndex is refused even when numeric');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":-1,"issued":true}]'::jsonb)
$sql$, '23514', 'O4 a negative passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":1.5,"issued":true}]'::jsonb)
$sql$, '23514', 'O5 a fractional passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":null,"issued":true}]'::jsonb)
$sql$, '23514', 'O6 a null passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":{"n":0},"issued":true}]'::jsonb)
$sql$, '23514', 'O7 an object passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":[0],"issued":true}]'::jsonb)
$sql$, '23514', 'O8 an array passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":false}]'::jsonb)
$sql$, '23514', 'O9 issued false is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":"true"}]'::jsonb)
$sql$, '23514', 'O10 issued as the string true is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":null}]'::jsonb)
$sql$, '23514', 'O11 issued null is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0}]'::jsonb)
$sql$, '23514', 'O12 a missing issued is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"issued":true}]'::jsonb)
$sql$, '23514', 'O13 a missing passengerIndex is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":true,"x":1}]'::jsonb)
$sql$, '23514', 'O14 an extra key is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '[{"passengerIndex":0,"issued":true},"FX-000123"]'::jsonb)
$sql$, '23514', 'O15 a non-object element is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', '{"passengerIndex":0,"issued":true}'::jsonb)
$sql$, '23514', 'O16 coverage that is not an array is refused');
select pg_temp.expect_error($sql$
  select public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c3', 'null'::jsonb)
$sql$, '23514', 'O17 null coverage is refused');

-- O18. The accepted shape: an empty array, and a passenger index with issued true.
do $$
begin
  perform public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c5', '[]'::jsonb);
  perform public.app_booking_set_coverage('00000000-0000-0000-0000-0000000019c5', '[{"passengerIndex":1,"issued":true}]'::jsonb);
  if (select jsonb_array_length(supplier_ticket_coverage) from public.bookings where id = '00000000-0000-0000-0000-0000000019c5') <> 1 then
    raise exception 'FAILED O18: a valid coverage must be stored';
  end if;
end $$;

rollback;
