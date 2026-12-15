-- Airport catalogue permissions (migration 20261217000600). Run on a database where a catalogue is published.
-- anon and authenticated must be refused every airport table and function; the service role must still work.

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set role %I', r);
    begin
      perform 1 from public.airports limit 1;
      raise exception 'airports are readable by %', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.airport_catalogue_pointer limit 1;
      raise exception 'the catalogue pointer is readable by %', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.airport_search('los', null, 5);
      raise exception 'airport_search is callable by %', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.airport_lookup(array['LOS']);
      raise exception 'airport_lookup is callable by %', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.airport_publish(gen_random_uuid());
      raise exception 'airport_publish is callable by %', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

set role service_role;
do $$
begin
  if (select count(*) from public.airports) < 1 then
    raise exception 'the service role cannot read the published catalogue';
  end if;
  if (public.airport_search('los', null, 5) ->> 'total')::integer < 1 then
    raise exception 'the service role search found nothing for LOS';
  end if;
end $$;
reset role;
