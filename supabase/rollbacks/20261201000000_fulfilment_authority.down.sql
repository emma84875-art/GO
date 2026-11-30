-- Rolls back 20261201000000_fulfilment_authority.sql. Refuses to run while the new fields or history hold data, so no
-- booking history, supplier order id, document or refund confirmation is lost silently.

do $$
begin
  if exists (select 1 from public.booking_status_history) then
    raise exception 'Rollback refused: booking status history holds rows';
  end if;
  if exists (select 1 from public.bookings
             where supplier_booking_reference is not null or supplier_ticket_coverage <> '[]'::jsonb or hold_expires_at is not null) then
    raise exception 'Rollback refused: bookings hold fulfilment data that this rollback would drop';
  end if;
  if exists (select 1 from public.payments where status = 'refund_pending' or refunded_minor > 0) then
    raise exception 'Rollback refused: payments hold refund states that the rollback would not represent';
  end if;
end $$;

drop trigger if exists booking_status_history_no_truncate on public.booking_status_history;
drop trigger if exists booking_status_history_append_only on public.booking_status_history;
drop trigger if exists bookings_fulfilment_guard on public.bookings;

drop function if exists public.app_booking_set_coverage(uuid, jsonb);
drop function if exists public.app_booking_history(uuid);
drop function if exists public.app_booking_record_order(uuid, text, text, jsonb);
drop function if exists public.app_booking_transition(uuid, text, text, text, timestamptz);
drop function if exists public.app_booking_set_terms(uuid, jsonb, timestamptz, text);
drop function if exists public.app_booking_load(uuid);
drop function if exists public.app_payment_confirm_refund(uuid, bigint, char, text, text);
drop function if exists public.app_payment_request_refund(uuid, text);
drop function if exists public.prevent_booking_history_change();
drop function if exists public.guard_booking_fulfilment();

drop table if exists public.booking_status_history;

alter table public.bookings
  drop column if exists supplier_ticket_coverage,
  drop column if exists supplier_booking_reference,
  drop column if exists hold_expires_at;

drop function if exists public.ticket_coverage_is_safe(jsonb);

-- Restores the service role's direct UPDATE on bookings that 20261201000000 revoked (the default grant before 19.3).
grant update on public.bookings to service_role;

-- Restores guard_payment_state exactly as defined in 20261126000000_booking_lifecycle.sql (without the refund_request branch).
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
