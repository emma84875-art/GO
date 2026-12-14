-- Branch-local pickup and return times. Each check is a fixed local time at a fixed branch, so the result does not depend on
-- when the test runs. Expects 20261217000400_car_rental_local_times.sql. Runs in one transaction and rolls back.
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

do $$
declare
  v timestamptz;
begin
  -- Lagos has no clock change: UTC+1 all year.
  v := public.car_local_instant('lagos_airport', date '2027-01-10', time '10:00');
  if v <> timestamptz '2027-01-10 09:00:00+00' then raise exception 'FAILED L1: Lagos winter 10:00 is %', v; end if;
  v := public.car_local_instant('lagos_airport', date '2027-07-10', time '10:00');
  if v <> timestamptz '2027-07-10 09:00:00+00' then raise exception 'FAILED L2: Lagos summer 10:00 is %', v; end if;

  -- London in winter (GMT, UTC+0).
  v := public.car_local_instant('london_stpancras', date '2027-01-10', time '10:00');
  if v <> timestamptz '2027-01-10 10:00:00+00' then raise exception 'FAILED L3: London winter 10:00 is %', v; end if;

  -- London in summer (BST, UTC+1).
  v := public.car_local_instant('london_stpancras', date '2027-07-10', time '10:00');
  if v <> timestamptz '2027-07-10 09:00:00+00' then raise exception 'FAILED L4: London summer 10:00 is %', v; end if;

  -- Spring change, 28 March 2027: clocks go 01:00 GMT to 02:00 BST. 01:30 does not exist; 02:30 does and is BST.
  v := public.car_local_instant('london_stpancras', date '2027-03-28', time '02:30');
  if v <> timestamptz '2027-03-28 01:30:00+00' then raise exception 'FAILED L5: London spring 02:30 is %', v; end if;
  v := public.car_local_instant('london_stpancras', date '2027-03-28', time '00:30');
  if v <> timestamptz '2027-03-28 00:30:00+00' then raise exception 'FAILED L6: London spring 00:30 is %', v; end if;

  -- Autumn change, 31 October 2027: clocks go 02:00 BST to 01:00 GMT. 01:30 occurs twice; 00:30 and 02:30 do not.
  v := public.car_local_instant('london_stpancras', date '2027-10-31', time '00:30');
  if v <> timestamptz '2027-10-30 23:30:00+00' then raise exception 'FAILED L7: London autumn 00:30 is %', v; end if;
  v := public.car_local_instant('london_stpancras', date '2027-10-31', time '02:30');
  if v <> timestamptz '2027-10-31 02:30:00+00' then raise exception 'FAILED L8: London autumn 02:30 is %', v; end if;

  -- An unknown branch has no instant.
  v := public.car_local_instant('no_such_branch', date '2027-01-10', time '10:00');
  if v is not null then raise exception 'FAILED L9: an unknown branch gave %', v; end if;
end;
$$;

-- The two refusals: a local time that does not exist, and one that occurs twice. Both are GO060 (invalid_rental).
select pg_temp.expect_error($q$select public.car_local_instant('london_stpancras', date '2027-03-28', time '01:30')$q$, 'GO060', 'M1: London spring gap');
select pg_temp.expect_error($q$select public.car_local_instant('london_stpancras', date '2027-10-31', time '01:30')$q$, 'GO060', 'M2: London autumn repeat');

-- A quote that uses a gap time is refused, not moved: the quote path goes through car_local_instant.
select pg_temp.expect_error($q$select public.app_car_availability('london_stpancras', date '2027-03-28', time '01:30', date '2027-03-30', time '10:00')$q$, 'GO060', 'M3: availability in a gap');

rollback;
