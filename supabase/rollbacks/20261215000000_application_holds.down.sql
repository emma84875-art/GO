-- Rolls back 20261215000000_application_holds.sql. Refuses to run while any hold exists, so no customer hold is lost silently.

do $$
begin
  if exists (select 1 from public.application_holds) then
    raise exception 'Rollback refused: application holds hold rows';
  end if;
end;
$$;

drop function if exists public.app_hold_close(uuid, text);
drop function if exists public.app_hold_expire_due(integer);
drop table if exists public.application_holds;
drop function if exists public.application_holds_refuse_delete();
drop function if exists public.application_holds_guard_update();
drop function if exists public.application_holds_set_clock();
