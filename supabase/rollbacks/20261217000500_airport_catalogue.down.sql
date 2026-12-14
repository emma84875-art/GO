-- Rolls back 20261217000500_airport_catalogue.sql. Refuses to run while a published airport catalogue exists, so the search
-- the customer uses cannot disappear silently. Staged rows and retired versions are discarded with their tables.
do $$
begin
  if exists (select 1 from public.airport_catalogue_pointer) then
    raise exception 'an airport catalogue is published; unpublish it before rolling back' using errcode = 'GO081';
  end if;
end;
$$;

drop function if exists public.airport_lookup(text[]);
drop function if exists public.airport_search(text, text[], integer);
drop function if exists public.airport_publish(uuid);
drop table if exists public.airport_catalogue_pointer;
drop table if exists public.airports;
drop table if exists public.airport_staging;
drop table if exists public.airport_dataset_versions;
