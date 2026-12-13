-- Rolls back 20261217000100_idempotency_records.sql. Refuses to run while any record exists, so no hotel idempotency
-- result is lost silently. Run 20261217000200_hotel_bookings.down.sql first; it refuses while hotel records exist.

do $$
begin
  if exists (select 1 from public.idempotency_records) then
    raise exception 'Rollback refused: idempotency records hold rows';
  end if;
end;
$$;

drop function if exists public.idempotent_replay(uuid, text, text, text);
drop trigger if exists idempotency_records_append_only on public.idempotency_records;
drop function if exists public.idempotency_records_are_append_only();
drop table if exists public.idempotency_records;
