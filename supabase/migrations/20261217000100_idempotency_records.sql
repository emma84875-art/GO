-- Product-neutral idempotency records. Hotel quotes and bookings use this table; flight bookings keep their own table
-- (flight_idempotency, 20261216000000_flight_bookings.sql), which this migration does not change.
--
-- One result per (user, scope, key). A repeat with the same request hash returns the earlier result; a repeat with a
-- different hash raises GO020. Records are append-only.
--
-- Scopes are dotted lowercase names such as 'hotel.quote.create'. The table does not list products, so a new product adds
-- its scopes without changing this migration.

-- 1. Records.
create table public.idempotency_records (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  scope            text not null check (length(scope) between 3 and 64 and scope ~ '^[a-z]+(\.[a-z]+)+$'),
  idempotency_key  text not null check (length(idempotency_key) between 8 and 128),
  request_hash     text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  result_id        uuid not null,
  created_at       timestamptz not null default now(),
  primary key (user_id, scope, idempotency_key)
);

-- 2. Append-only.
create function public.idempotency_records_are_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'idempotency records are append-only' using errcode = 'check_violation';
end;
$$;

create trigger idempotency_records_append_only
  before update or delete on public.idempotency_records
  for each row execute function public.idempotency_records_are_append_only();

-- 3. Row security and grants: the service role only, as for the other booking tables.
alter table public.idempotency_records enable row level security;
revoke all on public.idempotency_records from anon, authenticated;
grant select, insert on public.idempotency_records to service_role;

-- 4. The replay guard. Serialises the same (user, scope, key) and returns the earlier result for a repeat. Raises for a
--    conflict. Returns the stored result id, or null when the key is new.
create function public.idempotent_replay(p_user uuid, p_scope text, p_key text, p_hash text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.idempotency_records;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_scope || ':' || p_key, 0));
  select * into v_row from public.idempotency_records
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

revoke all on function public.idempotent_replay(uuid, text, text, text) from public, anon, authenticated;
