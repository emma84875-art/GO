-- Milestone 1 application hold checks. Runs in one transaction and rolls back. Expects every migration applied, including
-- 20261215000000_application_holds.sql. Each failed check raises an exception. Holds are backdated with triggers
-- disabled, which needs a superuser, as the test runner uses. The rows are fixture data, not customer data.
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

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000015a1');

-- 1. The database clock wins: client-supplied times are replaced, and the 15-minute rule holds.
insert into public.application_holds (id, user_id, product_type, offer_ref, created_at, expires_at, status)
  values ('00000000-0000-0000-0000-0000000015b1', '00000000-0000-0000-0000-0000000015a1', 'flight', 'offer-a',
          '2000-01-01T00:00:00Z', '2000-01-01T00:05:00Z', 'released');
do $$
declare
  v_hold public.application_holds;
begin
  select * into v_hold from public.application_holds where id = '00000000-0000-0000-0000-0000000015b1';
  if v_hold.created_at < now() - interval '1 minute' or v_hold.created_at > now() + interval '1 minute' then
    raise exception 'FAILED clock override: created_at was not set from the database clock (%)', v_hold.created_at;
  end if;
  if v_hold.expires_at - v_hold.created_at <> interval '15 minutes' then
    raise exception 'FAILED ttl: expiry is not 15 minutes after creation';
  end if;
  if v_hold.status <> 'active' or v_hold.closed_at is not null then
    raise exception 'FAILED status override: a new hold must be active and open';
  end if;
end;
$$;

-- 2. Unknown product types are refused.
select pg_temp.expect_error(
  $sql$ insert into public.application_holds (user_id, product_type, offer_ref)
        values ('00000000-0000-0000-0000-0000000015a1', 'ferry', 'offer-x') $sql$,
  '23514', 'unknown product type');

-- 3. An active, unexpired hold can be converted once.
insert into public.application_holds (id, user_id, product_type, offer_ref)
  values ('00000000-0000-0000-0000-0000000015b2', '00000000-0000-0000-0000-0000000015a1', 'hotel', 'offer-b');
do $$
declare
  v_hold public.application_holds;
begin
  v_hold := public.app_hold_close('00000000-0000-0000-0000-0000000015b2', 'converted');
  if v_hold.status <> 'converted' or v_hold.closed_at is null then
    raise exception 'FAILED convert: an active hold did not close as converted';
  end if;
end;
$$;

select pg_temp.expect_error(
  $sql$ select public.app_hold_close('00000000-0000-0000-0000-0000000015b2', 'released') $sql$,
  '23514', 'closed hold cannot close again');

-- 4. Expiry: backdate a hold past its 15 minutes with triggers off, then run the expiry worker.
insert into public.application_holds (id, user_id, product_type, offer_ref)
  values ('00000000-0000-0000-0000-0000000015b3', '00000000-0000-0000-0000-0000000015a1', 'car_rental', 'offer-c');
insert into public.application_holds (id, user_id, product_type, offer_ref)
  values ('00000000-0000-0000-0000-0000000015b4', '00000000-0000-0000-0000-0000000015a1', 'cruise', 'offer-d');
set local session_replication_role = replica;
update public.application_holds
   set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-0000000015b3';
set local session_replication_role = origin;

-- An expired hold cannot be converted, even before the expiry worker has marked it.
select pg_temp.expect_error(
  $sql$ select public.app_hold_close('00000000-0000-0000-0000-0000000015b3', 'converted') $sql$,
  '23514', 'expired but unprocessed hold cannot be converted');

do $$
declare
  v_count integer;
begin
  v_count := public.app_hold_expire_due(10);
  if v_count <> 1 then
    raise exception 'FAILED expiry count: expected 1 due hold, got %', v_count;
  end if;
  if (select status from public.application_holds where id = '00000000-0000-0000-0000-0000000015b3') <> 'expired' then
    raise exception 'FAILED expiry: the due hold was not marked expired';
  end if;
  if (select status from public.application_holds where id = '00000000-0000-0000-0000-0000000015b4') <> 'active' then
    raise exception 'FAILED expiry: a live hold was expired early';
  end if;
  -- Idempotent: a second run finds nothing new.
  if public.app_hold_expire_due(10) <> 0 then
    raise exception 'FAILED expiry idempotency: second run expired more holds';
  end if;
end;
$$;

select pg_temp.expect_error(
  $sql$ select public.app_hold_expire_due(0) $sql$,
  '22023', 'expiry batch size must be positive');

-- 5. Closed holds are immutable, and holds are never deleted.
select pg_temp.expect_error(
  $sql$ update public.application_holds set status = 'active', closed_at = null
        where id = '00000000-0000-0000-0000-0000000015b3' $sql$,
  '23514', 'expired hold cannot be reopened');
select pg_temp.expect_error(
  $sql$ update public.application_holds set offer_ref = 'changed' where id = '00000000-0000-0000-0000-0000000015b4' $sql$,
  '23514', 'hold identity fields are fixed');
select pg_temp.expect_error(
  $sql$ delete from public.application_holds where id = '00000000-0000-0000-0000-0000000015b4' $sql$,
  '23514', 'holds are not deleted');

-- 6. Customer roles have no direct access to holds. Only the service role uses the functions.
set local role authenticated;
select pg_temp.expect_error(
  $sql$ select count(*) from public.application_holds $sql$,
  '42501', 'authenticated role cannot read holds directly');
reset role;

rollback;
