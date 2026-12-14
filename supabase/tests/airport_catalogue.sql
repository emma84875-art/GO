-- Airport catalogue checks. Run after the airport sample (packages/airports/test/fixtures/airports-sample.csv, real source rows)
-- has been published into this database by scripts/import-airports.mjs. Every check raises on failure.

do $$
declare
  answer jsonb;
  zone text;
  n integer;
begin
  -- A1: a three-letter code ranks its airport first and never matches a country name (FRA must not match France).
  answer := public.airport_search('FRA', array[]::text[], 20);
  if answer->'results'->0->>'iata' <> 'FRA' then raise exception 'A1 failed: FRA did not rank first'; end if;
  if exists (select 1 from jsonb_array_elements(answer->'results') r where (r->>'score')::int <= 15) then
    raise exception 'A1 failed: FRA produced a country-only match';
  end if;

  -- A2: a country name matches through the codes the caller passes; without them it matches nothing.
  answer := public.airport_search('France', array['FR'], 20);
  if not exists (select 1 from jsonb_array_elements(answer->'results') r where r->>'iata' = 'CDG') then raise exception 'A2 failed: France did not find CDG'; end if;
  -- Without the codes, a country name adds no country-only match (score 10). Municipality matches such as Roissy-en-France remain.
  if exists (select 1 from jsonb_array_elements((public.airport_search('France', array[]::text[], 50))->'results') r where (r->>'score')::int = 10) then
    raise exception 'A2 failed: a country name matched without its codes';
  end if;

  -- A3: a two-letter country code matches exactly that country.
  answer := public.airport_search('GB', array['GB'], 20);
  if not exists (select 1 from jsonb_array_elements(answer->'results') r where r->>'iata' = 'LHR') then raise exception 'A3 failed: GB did not find LHR'; end if;

  -- A4: the total is exact and the list is limited to the requested size. No silent cap.
  answer := public.airport_search('a', array[]::text[], 2);
  if jsonb_array_length(answer->'results') <> 2 then raise exception 'A4 failed: limit 2 returned %', jsonb_array_length(answer->'results'); end if;
  if (answer->>'total')::int < 3 then raise exception 'A4 failed: total % is not the real match count', answer->>'total'; end if;

  -- A5: the limit must be between 1 and 50.
  begin
    perform public.airport_search('a', array[]::text[], 0);
    raise exception 'A5 failed: limit 0 was accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.airport_search('a', array[]::text[], 51);
    raise exception 'A5 failed: limit 51 was accepted';
  exception when sqlstate '22023' then null;
  end;

  -- A6: airports that are not commercial destinations are never offered: a heliport, a seaplane base and a small airport
  -- without scheduled service, each with an IATA code in the source.
  if (public.airport_search('SPQ', array[]::text[], 20))->>'total' <> '0' then raise exception 'A6 failed: a heliport was offered'; end if;
  if (public.airport_search('WLR', array[]::text[], 20))->>'total' <> '0' then raise exception 'A6 failed: a seaplane base was offered'; end if;
  if (public.airport_search('CSE', array[]::text[], 20))->>'total' <> '0' then raise exception 'A6 failed: an airport without scheduled service was offered'; end if;

  -- A7: lookup names any IATA-coded airport and says whether it is commercial.
  answer := public.airport_lookup(array['SPQ', 'CSE', 'LOS']);
  if jsonb_array_length(answer) <> 3 then raise exception 'A7 failed: lookup returned % rows', jsonb_array_length(answer); end if;
  if exists (select 1 from jsonb_array_elements(answer) r where r->>'iata' in ('SPQ', 'CSE') and (r->>'commercial')::boolean) then
    raise exception 'A7 failed: a non-commercial airport is marked commercial';
  end if;

  -- A8: every commercial row is a large, medium or small airport with scheduled service and an IATA code.
  select count(*) into n from public.airports a join public.airport_catalogue_pointer p using (version_id)
    where a.classification = 'commercial' and (a.airport_type not in ('large_airport', 'medium_airport', 'small_airport') or not a.scheduled_service or a.iata_code is null);
  if n <> 0 then raise exception 'A8 failed: % commercial rows break the rules', n; end if;

  -- A9: time zones are set only where a country has one zone (Frankfurt is Berlin, not Busingen; Seattle-style multi-zone countries stay unknown).
  select a.time_zone into zone from public.airports a join public.airport_catalogue_pointer p using (version_id) where a.iata_code = 'FRA';
  if zone is distinct from 'Europe/Berlin' then raise exception 'A9 failed: FRA time zone is %', zone; end if;
  if exists (select 1 from public.airports a join public.airport_catalogue_pointer p using (version_id) where a.iata_code = 'JFK' and a.time_zone is not null) then
    raise exception 'A9 failed: a multi-zone country received a guessed time zone';
  end if;

  -- A10: a second publication of the same file is refused, and nothing is left behind.
  begin
    insert into public.airport_dataset_versions (id, source_name, source_sha256, source_bytes, tzdata_sha256, status, record_count, commercial_count, stats)
      select '99999999-9999-4999-8999-999999999999', source_name, source_sha256, source_bytes, tzdata_sha256, 'staged', 1, 0, stats
      from public.airport_dataset_versions where status = 'published';
    perform public.airport_publish('99999999-9999-4999-8999-999999999999');
    raise exception 'A10 failed: the same file was published twice';
  exception when sqlstate 'GO073' then null;
  end;

  -- A11: staged rows must match the validated count.
  begin
    insert into public.airport_dataset_versions (id, source_name, source_sha256, source_bytes, tzdata_sha256, status, record_count, commercial_count, stats)
      values ('88888888-8888-4888-8888-888888888888', 'test', repeat('b', 64), 10, repeat('c', 64), 'staged', 2, 1, '{}'::jsonb);
    perform public.airport_publish('88888888-8888-4888-8888-888888888888');
    raise exception 'A11 failed: a version with missing rows was published';
  exception when sqlstate 'GO071' then null;
  end;

  -- A12: with no published catalogue, search refuses (GO080). The delete is undone when the refusal is caught.
  begin
    delete from public.airport_catalogue_pointer;
    perform public.airport_search('FRA', array[]::text[], 5);
    raise exception 'A12 failed: search ran without a catalogue';
  exception when sqlstate 'GO080' then null;
  end;
  if not exists (select 1 from public.airport_catalogue_pointer) then raise exception 'A12 failed: the pointer was not restored'; end if;
end;
$$;
