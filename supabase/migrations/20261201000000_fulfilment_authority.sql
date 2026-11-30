-- Phase 19.3: durable fulfilment state, refund requests and their confirmation (docs/27).
--
-- The database is the only authority for a booking's status, its supplier order id and booking reference, its ticket
-- coverage, its hold expiry and its offer. The application's fulfilment store holds no booking state of its own. Every change goes
-- through the functions below, which apply the 19.1 transition rules and write an append-only history.
--
-- Passenger names, dates of birth and ticket numbers are NOT stored here. Ticket numbers are encrypted at rest by the
-- Phase 14 decision, and the key management they need is not built (docs/26, section 9). The booking keeps only
-- ticket COVERAGE: which passenger indexes have an issued ticket. The ticket numbers themselves are read back from the
-- supplier when they are needed, and the supplier is the source for them.
--
-- Security: every function is security definer with a pinned search path. Only service_role may execute them.

-- Ticket coverage is a JSON array of exactly { "passengerIndex": n, "issued": true }, where n is a non-negative JSON integer.
-- Every other shape is refused: a string, object, array, null, fraction or negative index; a boolean other than true; a
-- missing or extra key. Checking key names alone is not enough, because a ticket number can sit inside an allowed key's
-- value. This is the only guard that stops a ticket number reaching the bookings table in plain text.
create or replace function public.ticket_coverage_is_safe(p_coverage jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  -- CASE makes each test run only on the shape it applies to. Without it, an operator on a scalar or an array element could
  -- raise a different error from the refusal the callers expect.
  select case
    when jsonb_typeof(p_coverage) is distinct from 'array' then false
    else not exists (
      select 1 from jsonb_array_elements(p_coverage) e
      where case
        when jsonb_typeof(e) is distinct from 'object' then true
        else (e - 'passengerIndex' - 'issued') <> '{}'::jsonb
          or not (e ? 'passengerIndex')
          or not (e ? 'issued')
          or jsonb_typeof(e -> 'passengerIndex') is distinct from 'number'
          or (e ->> 'passengerIndex') !~ '^(0|[1-9][0-9]{0,8})$'
          or (e -> 'issued') is distinct from 'true'::jsonb
      end
    )
  end
$$;

-- 1. Booking fields.
alter table public.bookings
  add column hold_expires_at            timestamptz,
  add column supplier_booking_reference text check (supplier_booking_reference is null or length(supplier_booking_reference) between 1 and 120),
  add column supplier_ticket_coverage   jsonb not null default '[]'::jsonb check (public.ticket_coverage_is_safe(supplier_ticket_coverage));

-- The supplier order id, supplier booking reference, offer and hold expiry are write-once: a second, different value is
-- refused. A repeated identical write is allowed.
create or replace function public.guard_booking_fulfilment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.supplier_order_id is not null and new.supplier_order_id is distinct from old.supplier_order_id then
    raise exception 'A supplier order id is recorded once and cannot change' using errcode = 'check_violation';
  end if;
  if old.supplier_booking_reference is not null and new.supplier_booking_reference is distinct from old.supplier_booking_reference then
    raise exception 'A supplier booking reference is recorded once and cannot change' using errcode = 'check_violation';
  end if;
  if old.offer_snapshot <> '{}'::jsonb and new.offer_snapshot is distinct from old.offer_snapshot then
    raise exception 'A booking offer is recorded once and cannot change' using errcode = 'check_violation';
  end if;
  if old.hold_expires_at is not null and new.hold_expires_at is distinct from old.hold_expires_at then
    raise exception 'A hold expiry is recorded once and cannot change' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger bookings_fulfilment_guard
  before update of supplier_order_id, supplier_booking_reference, offer_snapshot, hold_expires_at on public.bookings
  for each row execute function public.guard_booking_fulfilment();

-- 2. Append-only status history. Written only by app_booking_transition.
create table public.booking_status_history (
  id           bigint generated always as identity primary key,
  booking_id   uuid not null references public.bookings (id) on delete restrict,
  from_status  text,
  to_status    text not null,
  event        text not null check (length(event) between 1 and 200),
  actor_label  text not null check (length(actor_label) between 1 and 200),
  recorded_at  timestamptz not null default now()
);

create index booking_status_history_booking_idx on public.booking_status_history (booking_id, id);

alter table public.booking_status_history enable row level security;
revoke all on public.booking_status_history from public, anon, authenticated;

create or replace function public.prevent_booking_history_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception 'Booking status history is append-only' using errcode = 'check_violation';
end $$;

create trigger booking_status_history_append_only
  before update or delete on public.booking_status_history
  for each row execute function public.prevent_booking_history_change();

create trigger booking_status_history_no_truncate
  before truncate on public.booking_status_history
  for each statement execute function public.prevent_booking_history_change();

-- 3. Refund request. A captured payment moves to refund_pending only from a backend workflow, and only after the booking
-- is cancelled. The guard accepts this new authority flag for that single move (section 5 below).
create or replace function public.app_payment_request_refund(p_payment_id uuid, p_workflow text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay public.payments%rowtype;
  v_booking_status text;
begin
  if p_workflow is null or length(trim(p_workflow)) = 0 then
    raise exception 'A refund request needs a named backend workflow' using errcode = 'check_violation';
  end if;
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'Unknown payment' using errcode = 'check_violation';
  end if;
  select booking_status into v_booking_status from public.bookings where id = v_pay.booking_id for update;
  if v_booking_status not in ('cancelled', 'refund_pending') then
    raise exception 'A refund is requested only for a cancelled booking' using errcode = 'check_violation';
  end if;
  if v_pay.status = 'refund_pending' then
    return; -- a repeated request changes nothing
  end if;
  if v_pay.status <> 'captured' then
    raise exception 'Only a captured payment can be refunded' using errcode = 'check_violation';
  end if;

  perform set_config('go.payment_authority', 'refund_request', true);
  update public.payments set status = 'refund_pending', updated_at = now() where id = p_payment_id;
  perform set_config('go.payment_authority', '', true);

  insert into public.payment_financial_events (payment_id, booking_id, action, from_status, to_status, actor_kind, actor_label, called_as)
  values (p_payment_id, v_pay.booking_id, 'status_changed', 'captured', 'refund_pending', 'backend_workflow',
          'backend:' || p_workflow, session_user);
end $$;

-- 4. Refund confirmation. Recorded only after the backend looked the refund up at the provider and the provider reports
-- it refunded for the captured amount and currency. Never from a browser or from a request the backend has not verified.
create or replace function public.app_payment_confirm_refund(
  p_payment_id       uuid,
  p_amount_minor     bigint,
  p_currency         char(3),
  p_verification     text,
  p_workflow         text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay public.payments%rowtype;
begin
  if p_verification is distinct from 'provider_lookup' then
    raise exception 'A refund is confirmed only after the provider lookup' using errcode = 'check_violation';
  end if;
  if p_workflow is null or length(trim(p_workflow)) = 0 then
    raise exception 'A refund confirmation needs a named backend workflow' using errcode = 'check_violation';
  end if;
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'Unknown payment' using errcode = 'check_violation';
  end if;
  if v_pay.status = 'refunded' then
    return 'no_change';
  end if;
  if v_pay.status <> 'refund_pending' then
    raise exception 'A refund is confirmed only for a payment whose refund was requested' using errcode = 'check_violation';
  end if;
  if p_amount_minor is distinct from v_pay.captured_minor or p_currency is distinct from v_pay.currency then
    raise exception 'The provider refund does not match the captured amount and currency' using errcode = 'check_violation';
  end if;

  perform set_config('go.payment_authority', 'provider_event', true);
  update public.payments set status = 'refunded', refunded_minor = v_pay.captured_minor, updated_at = now() where id = p_payment_id;
  perform set_config('go.payment_authority', '', true);

  insert into public.payment_financial_events (payment_id, booking_id, action, from_status, to_status, actor_kind, actor_label, called_as)
  values (p_payment_id, v_pay.booking_id, 'status_changed', 'refund_pending', 'refunded', 'backend_workflow',
          'backend:' || p_workflow, session_user);
  return 'applied';
end $$;

-- 5. Payment guard: accept the refund_request authority for captured -> refund_pending only. Otherwise the 19.1 rules
-- are unchanged (copied from 20261126000000_booking_lifecycle.sql, guard_payment_state).
create or replace function public.guard_payment_state()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_authority text := nullif(current_setting('go.payment_authority', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status <> 'initiated' or coalesce(new.captured_minor, 0) <> 0 or new.provider_settled_at is not null then
      raise exception 'A payment is created as initiated; any other state is reached only through the payment functions'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status
     and new.captured_minor is not distinct from old.captured_minor
     and new.provider_settled_at is not distinct from old.provider_settled_at
     and new.capture_requested_at is not distinct from old.capture_requested_at then
    return new;
  end if;

  if auth.uid() is not null then
    raise exception 'A signed-in user cannot change a payment. Capture requests and provider results come from the backend'
      using errcode = 'check_violation';
  end if;
  if v_authority is null then
    raise exception 'A payment changes only through a backend capture request or a verified provider event'
      using errcode = 'check_violation';
  end if;

  if new.status is distinct from old.status then
    if v_authority = 'capture_request' then
      if not (old.status = 'authorised' and new.status = 'capture_requested') then
        raise exception 'A capture request can only move an authorised payment to capture_requested'
          using errcode = 'check_violation';
      end if;
    elsif v_authority = 'refund_request' then
      if not (old.status = 'captured' and new.status = 'refund_pending') then
        raise exception 'A refund request can only move a captured payment to refund_pending'
          using errcode = 'check_violation';
      end if;
    elsif v_authority = 'provider_event' then
      if new.status = 'capture_requested' then
        raise exception 'Only a backend capture request can move a payment to capture_requested'
          using errcode = 'check_violation';
      end if;
      if not public.payment_transition_allowed(old.status, new.status) then
        raise exception 'Illegal payment transition from % to %', old.status, new.status using errcode = 'check_violation';
      end if;
    else
      raise exception 'Unknown payment authority' using errcode = 'check_violation';
    end if;
  end if;

  if new.status = 'captured' and (new.captured_minor is null or new.captured_minor <= 0 or new.captured_minor > new.amount_minor) then
    raise exception 'A captured payment needs a captured amount above zero and no larger than the payment amount'
      using errcode = 'check_violation';
  end if;
  if old.status = 'captured' and new.captured_minor is distinct from old.captured_minor then
    raise exception 'A captured amount cannot change once the payment is captured' using errcode = 'check_violation';
  end if;
  if old.provider_settled_at is not null and new.provider_settled_at is distinct from old.provider_settled_at then
    raise exception 'Provider settlement is already recorded and cannot change' using errcode = 'check_violation';
  end if;
  if new.provider_settled_at is not null and new.status not in ('captured', 'refund_pending', 'refunded') then
    raise exception 'Provider settlement is recorded only for a captured payment' using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- 6. Booking functions. Each is the only writer of its columns.

-- Reads everything the fulfilment path needs. Passenger data is not part of the result.
create or replace function public.app_booking_load(p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_build_object(
      'id', b.id,
      'status', b.booking_status,
      'status_reason', b.status_reason,
      'supplier_name', b.supplier_name,
      'ticketing_partner', b.ticketing_partner,
      'order_id', b.supplier_order_id,
      'booking_reference', b.supplier_booking_reference,
      'ticket_coverage', b.supplier_ticket_coverage,
      'offer', b.offer_snapshot,
      'hold_expires_at', b.hold_expires_at,
      'display_amount_minor', b.display_amount_minor,
      'display_currency', trim(b.display_currency),
      'supplier_amount_minor', b.supplier_amount_minor,
      'supplier_currency', trim(b.supplier_currency),
      'live_payment_id', (
        select p.id from public.payments p
        where p.booking_id = b.id
          -- 'released' stays linked: a release recorded before a crash must still be found to recover the booking (D4).
          and p.status in ('initiated', 'authorised', 'capture_requested', 'captured', 'released', 'refund_pending', 'review_required')
        order by p.created_at desc
        limit 1)
    )
    from public.bookings b where b.id = p_booking), null::jsonb);
$$;

-- Sets the terms of a booking once, at the point it is quoted and held: its offer, hold expiry and supplier name.
create or replace function public.app_booking_set_terms(
  p_booking uuid,
  p_offer jsonb,
  p_hold_expires_at timestamptz,
  p_supplier_name text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_offer is null or jsonb_typeof(p_offer) <> 'object' then
    raise exception 'A booking offer must be a JSON object' using errcode = 'check_violation';
  end if;
  update public.bookings
    set offer_snapshot = p_offer,
        hold_expires_at = p_hold_expires_at,
        supplier_name = coalesce(supplier_name, p_supplier_name),
        updated_at = now()
    where id = p_booking;
  if not found then
    raise exception 'Unknown booking' using errcode = 'check_violation';
  end if;
end $$;

-- Moves a booking through the 19.1 transition rules. The guard trigger refuses an illegal move, and the milestone
-- constraints keep the timestamps consistent. A repeated move to the current status changes nothing.
create or replace function public.app_booking_transition(
  p_booking       uuid,
  p_to            text,
  p_event         text,
  p_supplier_name text,
  p_at            timestamptz
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_from text;
begin
  if p_event is null or length(trim(p_event)) = 0 then
    raise exception 'A booking transition needs an event name' using errcode = 'check_violation';
  end if;
  select booking_status into v_from from public.bookings where id = p_booking for update;
  if not found then
    raise exception 'Unknown booking' using errcode = 'check_violation';
  end if;
  if v_from = p_to then
    return p_to;
  end if;

  update public.bookings set
    booking_status = p_to,
    status_reason = left(p_event, 500),
    quoted_at = case when p_to = 'quoted' then coalesce(quoted_at, p_at) else quoted_at end,
    authorised_at = case when p_to = 'authorised' then coalesce(authorised_at, p_at) else authorised_at end,
    partner_order_confirmed_at = case when p_to = 'partner_ordered' then coalesce(partner_order_confirmed_at, p_at) else partner_order_confirmed_at end,
    ticketing_partner = case when p_to = 'partner_ordered' then coalesce(ticketing_partner, p_supplier_name) else ticketing_partner end,
    tickets_issued_at = case when p_to in ('tickets_issued', 'partially_fulfilled') then coalesce(tickets_issued_at, p_at) else tickets_issued_at end,
    tickets_verified_at = case when p_to = 'verified' then coalesce(tickets_verified_at, p_at) else tickets_verified_at end,
    captured_at = case when p_to = 'captured' then coalesce(captured_at, p_at) else captured_at end,
    confirmed_at = case when p_to = 'confirmed' then coalesce(confirmed_at, p_at) else confirmed_at end,
    updated_at = now()
  where id = p_booking;

  insert into public.booking_status_history (booking_id, from_status, to_status, event, actor_label)
  values (p_booking, v_from, p_to, left(p_event, 200), session_user);
  return p_to;
end $$;

-- Reads the status history of a booking, oldest first. Read-only; the history itself is append-only.
create or replace function public.app_booking_history(p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'at', h.recorded_at, 'from', h.from_status, 'to', h.to_status, 'event', h.event)
         order by h.id), '[]'::jsonb)
  from public.booking_status_history h
  where h.booking_id = p_booking;
$$;

-- Records the supplier's order. The order id is write-once: a second, different order is refused. The ticket coverage
-- is replaced with what the supplier reported (passenger indexes only, never ticket numbers).
create or replace function public.app_booking_record_order(
  p_booking           uuid,
  p_order_id          text,
  p_booking_reference text,
  p_coverage          jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order text;
begin
  if p_order_id is null or length(trim(p_order_id)) = 0 then
    raise exception 'A supplier order id is required' using errcode = 'check_violation';
  end if;
  if not public.ticket_coverage_is_safe(p_coverage) then
    raise exception 'Ticket coverage holds only passenger indexes, never ticket numbers' using errcode = 'check_violation';
  end if;
  select supplier_order_id into v_order from public.bookings where id = p_booking for update;
  if not found then
    raise exception 'Unknown booking' using errcode = 'check_violation';
  end if;
  if v_order is not null and v_order <> p_order_id then
    raise exception 'A different supplier order is already recorded for this booking' using errcode = 'check_violation';
  end if;
  update public.bookings set
    supplier_order_id = p_order_id,
    supplier_booking_reference = coalesce(p_booking_reference, supplier_booking_reference),
    supplier_ticket_coverage = p_coverage,
    updated_at = now()
  where id = p_booking;
end $$;

-- Replaces the ticket coverage. Changing it does not change status.
create or replace function public.app_booking_set_coverage(p_booking uuid, p_coverage jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.ticket_coverage_is_safe(p_coverage) then
    raise exception 'Ticket coverage holds only passenger indexes, never ticket numbers' using errcode = 'check_violation';
  end if;
  update public.bookings set supplier_ticket_coverage = p_coverage, updated_at = now() where id = p_booking;
  if not found then
    raise exception 'Unknown booking' using errcode = 'check_violation';
  end if;
end $$;

-- 7. Privileges. Booking rows change only through the functions above. The service role keeps no direct UPDATE on bookings
-- (Supabase's default grant gives it one, and the test shim mirrors that default). Without this revoke, a direct status
-- update would skip the transition function and leave no history row. The functions are owned by the table owner, so they
-- keep their write access. Checked as the service role in supabase/tests/fulfilment_authority.sql.
revoke update on public.bookings from public, anon, authenticated, service_role;

-- Only the backend's service role may execute the new functions.
revoke execute on function public.guard_booking_fulfilment() from public, anon, authenticated;
revoke execute on function public.prevent_booking_history_change() from public, anon, authenticated;
revoke execute on function public.app_payment_request_refund(uuid, text) from public, anon, authenticated;
revoke execute on function public.app_payment_confirm_refund(uuid, bigint, char, text, text) from public, anon, authenticated;
revoke execute on function public.app_booking_load(uuid) from public, anon, authenticated;
revoke execute on function public.app_booking_set_terms(uuid, jsonb, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.app_booking_transition(uuid, text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.app_booking_record_order(uuid, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.app_booking_set_coverage(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.app_booking_history(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_coverage_is_safe(jsonb) from public, anon, authenticated;

grant execute on function public.app_payment_request_refund(uuid, text) to service_role;
grant execute on function public.app_payment_confirm_refund(uuid, bigint, char, text, text) to service_role;
grant execute on function public.app_booking_load(uuid) to service_role;
grant execute on function public.app_booking_set_terms(uuid, jsonb, timestamptz, text) to service_role;
grant execute on function public.app_booking_transition(uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.app_booking_record_order(uuid, text, text, jsonb) to service_role;
grant execute on function public.app_booking_set_coverage(uuid, jsonb) to service_role;
grant execute on function public.app_booking_history(uuid) to service_role;
