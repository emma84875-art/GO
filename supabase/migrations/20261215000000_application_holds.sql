-- Milestone 1 (GO multi-product backend rebuild): application holds.
-- A hold reserves an offer for 15 minutes. The database sets created_at and expires_at from its own clock, so a client
-- can never extend or backdate a hold. Expiry is processed by app_hold_expire_due, which claims rows with
-- FOR UPDATE SKIP LOCKED so concurrent workers never process the same hold twice. Converting a hold checks the database
-- clock too, so an expired hold cannot be converted even before the expiry worker has marked it.
-- No supplier is called here. A hold is GO's own reservation record, not supplier inventory.

create table public.application_holds (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  product_type  text not null check (product_type in ('flight', 'hotel', 'car_rental', 'holiday_package', 'cruise')),
  -- Opaque reference to the offer snapshot the hold was made against. Product tables own the snapshot itself.
  offer_ref     text not null check (length(offer_ref) between 1 and 200),
  status        text not null default 'active' check (status in ('active', 'expired', 'released', 'converted')),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  closed_at     timestamptz,
  constraint application_holds_ttl check (expires_at = created_at + interval '15 minutes'),
  constraint application_holds_closed check ((status = 'active') = (closed_at is null))
);

create index application_holds_due_idx on public.application_holds (expires_at) where status = 'active';
create index application_holds_user_idx on public.application_holds (user_id, created_at desc);

-- The database owns the clock. Any created_at or expires_at supplied by the caller is replaced.
create function public.application_holds_set_clock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  new.expires_at := new.created_at + interval '15 minutes';
  new.status := 'active';
  new.closed_at := null;
  return new;
end;
$$;

create trigger application_holds_set_clock
  before insert on public.application_holds
  for each row execute function public.application_holds_set_clock();

-- Closed holds are history. Only the status and closed_at fields may change, and only once, from active.
create function public.application_holds_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'active' then
    raise exception 'application hold % is closed and cannot change', old.id using errcode = 'check_violation';
  end if;
  if new.user_id is distinct from old.user_id or new.product_type is distinct from old.product_type
     or new.offer_ref is distinct from old.offer_ref or new.created_at is distinct from old.created_at
     or new.expires_at is distinct from old.expires_at then
    raise exception 'application hold identity and clock fields are fixed' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger application_holds_guard_update
  before update on public.application_holds
  for each row execute function public.application_holds_guard_update();

create function public.application_holds_refuse_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'application holds are not deleted; they expire or close' using errcode = 'check_violation';
end;
$$;

create trigger application_holds_refuse_delete
  before delete on public.application_holds
  for each row execute function public.application_holds_refuse_delete();

alter table public.application_holds enable row level security;
revoke all on public.application_holds from anon, authenticated;
grant select, insert, update on public.application_holds to service_role;

-- Marks every active hold whose expiry has passed. Returns the number of holds it expired.
-- Safe to run repeatedly and from several workers at once: a row locked by another worker is skipped, not waited for.
create function public.app_hold_expire_due(p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'p_limit must be between 1 and 1000' using errcode = 'invalid_parameter_value';
  end if;

  with due as (
    select id
    from public.application_holds
    where status = 'active' and expires_at <= now()
    order by expires_at, id
    limit p_limit
    for update skip locked
  ),
  expired as (
    update public.application_holds h
       set status = 'expired', closed_at = now()
      from due
     where h.id = due.id
    returning h.id
  )
  select count(*) into v_count from expired;

  return v_count;
end;
$$;

-- Closes an active hold as converted (a booking was made from it) or released (the customer let it go).
-- Refuses an expired hold even if the expiry worker has not run yet, because the database clock is authoritative.
create function public.app_hold_close(p_hold_id uuid, p_outcome text)
returns public.application_holds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hold public.application_holds;
begin
  if p_outcome not in ('converted', 'released') then
    raise exception 'outcome must be converted or released' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_hold from public.application_holds where id = p_hold_id for update;
  if not found then
    raise exception 'application hold not found' using errcode = 'no_data_found';
  end if;
  if v_hold.status <> 'active' then
    raise exception 'application hold is %, not active', v_hold.status using errcode = 'check_violation';
  end if;
  if v_hold.expires_at <= now() then
    raise exception 'application hold has expired' using errcode = 'check_violation';
  end if;

  update public.application_holds
     set status = p_outcome, closed_at = now()
   where id = p_hold_id
  returning * into v_hold;

  return v_hold;
end;
$$;

revoke all on function public.application_holds_set_clock() from public, anon, authenticated, service_role;
revoke all on function public.application_holds_guard_update() from public, anon, authenticated, service_role;
revoke all on function public.application_holds_refuse_delete() from public, anon, authenticated, service_role;
revoke all on function public.app_hold_expire_due(integer) from public, anon, authenticated;
revoke all on function public.app_hold_close(uuid, text) from public, anon, authenticated;
grant execute on function public.app_hold_expire_due(integer) to service_role;
grant execute on function public.app_hold_close(uuid, text) to service_role;
