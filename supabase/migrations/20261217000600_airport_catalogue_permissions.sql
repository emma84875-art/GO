-- Airport catalogue: remove the default API grants the catalogue never needs.
--
-- Supabase gives new tables and functions in public to anon, authenticated and service_role by default. Migration
-- 20261217000500 created the airport tables and functions without taking those grants back. The catalogue is read and
-- published only by the backend (the API's service role and the importer), so anon, authenticated and PUBLIC lose every
-- privilege on its tables and functions. Row level security stays enabled on every table, with no policy, so no signed-in
-- role could read or change a row even if a grant returned.
--
-- Migration 20261217000500 is not edited. An applied migration is never changed, so the correction is a forward step.
-- This migration has no rollback: restoring the default grants would give back access the catalogue must not have.

revoke all on public.airport_dataset_versions, public.airport_staging, public.airports, public.airport_catalogue_pointer
  from public, anon, authenticated;
revoke all on function public.airport_publish(uuid) from public, anon, authenticated;
revoke all on function public.airport_search(text, text[], integer) from public, anon, authenticated;
revoke all on function public.airport_lookup(text[]) from public, anon, authenticated;

-- The backend reads and publishes through the service role. Its privileges are explicit rather than inherited.
grant select, insert, update, delete on public.airport_dataset_versions, public.airport_staging, public.airports,
  public.airport_catalogue_pointer to service_role;
grant execute on function public.airport_publish(uuid) to service_role;
grant execute on function public.airport_search(text, text[], integer) to service_role;
grant execute on function public.airport_lookup(text[]) to service_role;
