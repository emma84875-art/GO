-- Airport catalogue: the global airport dataset used by customer flight search.
-- Source: OurAirports airports.csv (public domain). The importer (scripts/import-airports.mjs) validates the file, pins its
-- SHA-256, stages every row here and publishes the version in ONE transaction by calling airport_publish(). Searches read only
-- the published version named by airport_catalogue_pointer, so a half-loaded import is never visible.
--
-- Commercial rule (packages/airports/src/commercial.ts): IATA code, type large/medium/small_airport, scheduled_service yes.
-- Only commercial airports are offered by airport_search. Other airports are kept, labelled, and not offered as destinations.
--
-- Refusals: GO070 version not staged, GO071 row count mismatch, GO072 commercial count mismatch, GO073 this file is already
-- published, GO080 no airport catalogue has been published yet.

create table public.airport_dataset_versions (
  id uuid primary key,
  source_name text not null,
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_bytes bigint not null check (source_bytes > 0),
  tzdata_sha256 text not null check (tzdata_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('staged', 'published', 'retired')),
  record_count integer not null check (record_count > 0),
  commercial_count integer not null check (commercial_count >= 0),
  stats jsonb not null,
  staged_at timestamptz not null default now(),
  published_at timestamptz,
  check ((status = 'staged') = (published_at is null))
);

create table public.airport_staging (
  version_id uuid not null references public.airport_dataset_versions (id) on delete cascade,
  ident text not null,
  source_id integer not null,
  airport_type text not null,
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  elevation_ft integer,
  continent text not null check (continent in ('AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA')),
  country_code char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  region_code text not null,
  municipality text,
  scheduled_service boolean not null,
  icao_code text,
  iata_code char(3) check (iata_code is null or iata_code ~ '^[A-Z]{3}$'),
  gps_code text,
  local_code text,
  home_link text,
  wikipedia_link text,
  keywords text,
  time_zone text,
  classification text not null check (classification in ('commercial', 'iata_not_scheduled', 'iata_excluded_type', 'no_iata')),
  primary key (version_id, ident),
  check ((classification = 'no_iata') = (iata_code is null))
);
create unique index airport_staging_commercial_iata on public.airport_staging (version_id, iata_code) where classification = 'commercial';

create table public.airports (
  version_id uuid not null references public.airport_dataset_versions (id) on delete cascade,
  ident text not null,
  source_id integer not null,
  airport_type text not null,
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  elevation_ft integer,
  continent text not null check (continent in ('AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA')),
  country_code char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  region_code text not null,
  municipality text,
  scheduled_service boolean not null,
  icao_code text,
  iata_code char(3) check (iata_code is null or iata_code ~ '^[A-Z]{3}$'),
  gps_code text,
  local_code text,
  home_link text,
  wikipedia_link text,
  keywords text,
  time_zone text,
  classification text not null check (classification in ('commercial', 'iata_not_scheduled', 'iata_excluded_type', 'no_iata')),
  primary key (version_id, ident),
  check ((classification = 'no_iata') = (iata_code is null))
);
create unique index airports_commercial_iata on public.airports (version_id, iata_code) where classification = 'commercial';
create index airports_iata on public.airports (version_id, iata_code) where iata_code is not null;

create table public.airport_catalogue_pointer (
  singleton boolean primary key default true check (singleton),
  version_id uuid not null references public.airport_dataset_versions (id)
);

alter table public.airport_dataset_versions enable row level security;
alter table public.airport_staging enable row level security;
alter table public.airports enable row level security;
alter table public.airport_catalogue_pointer enable row level security;

-- Moves a staged version into the published table and makes it current. Runs inside the importer's transaction: any
-- refusal here rolls back the whole import, including the staged rows.
create or replace function public.airport_publish(p_version uuid)
returns jsonb
language plpgsql
as $$
declare
  v public.airport_dataset_versions%rowtype;
  staged_rows integer;
  staged_commercial integer;
begin
  perform pg_advisory_xact_lock(hashtext('go.airport_catalogue'));
  select * into v from public.airport_dataset_versions where id = p_version for update;
  if not found then
    raise exception 'no such airport version' using errcode = 'P0002';
  end if;
  if v.status <> 'staged' then
    raise exception 'airport version is not staged' using errcode = 'GO070';
  end if;
  if exists (select 1 from public.airport_dataset_versions where source_sha256 = v.source_sha256 and status = 'published') then
    raise exception 'this source file is already published' using errcode = 'GO073';
  end if;
  select count(*), count(*) filter (where classification = 'commercial')
    into staged_rows, staged_commercial
    from public.airport_staging where version_id = p_version;
  if staged_rows <> v.record_count then
    raise exception 'staged rows % do not match the validated count %', staged_rows, v.record_count using errcode = 'GO071';
  end if;
  if staged_commercial <> v.commercial_count or v.commercial_count = 0 then
    raise exception 'staged commercial airports % do not match the validated count %', staged_commercial, v.commercial_count
      using errcode = 'GO072';
  end if;

  insert into public.airports (
    version_id, ident, source_id, airport_type, name, latitude, longitude, elevation_ft, continent, country_code, region_code,
    municipality, scheduled_service, icao_code, iata_code, gps_code, local_code, home_link, wikipedia_link, keywords, time_zone,
    classification)
  select version_id, ident, source_id, airport_type, name, latitude, longitude, elevation_ft, continent, country_code, region_code,
    municipality, scheduled_service, icao_code, iata_code, gps_code, local_code, home_link, wikipedia_link, keywords, time_zone,
    classification
  from public.airport_staging where version_id = p_version;
  delete from public.airport_staging where version_id = p_version;

  -- The previous version keeps its metadata (status retired) but its airport rows are removed.
  delete from public.airports where version_id in (select id from public.airport_dataset_versions where status = 'published');
  update public.airport_dataset_versions set status = 'retired' where status = 'published';
  update public.airport_dataset_versions set status = 'published', published_at = now() where id = p_version;

  insert into public.airport_catalogue_pointer (singleton, version_id) values (true, p_version)
    on conflict (singleton) do update set version_id = excluded.version_id;
  return jsonb_build_object('version', p_version, 'records', v.record_count, 'commercial', v.commercial_count);
end;
$$;

-- Ranked commercial airport search over the published version. Scores (highest first):
--   IATA code exact 100, IATA prefix 80, ICAO code exact 90, municipality prefix 60, municipality contains 40,
--   airport name contains 20, country code exact 15, country name 10 (the caller passes only the matching country codes).
-- Equal scores are ordered by airport size (large, then medium, then small), then by IATA code, so a city's main airport
-- comes first.
-- Matches INSIDE a word (municipality contains, name contains) need four or more letters, so the three-letter code FRA
-- does not match "Roissy-en-France". Shorter texts match only from the start of a word.
-- Returns { total, results }: total is the exact number of matches; results holds at most p_limit (1 to 50) of them.
create or replace function public.airport_search(p_query text, p_country_codes text[], p_limit integer)
returns jsonb
language plpgsql
stable
as $$
declare
  q text := lower(btrim(coalesce(p_query, '')));
  current_version uuid;
  answer jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'limit must be between 1 and 50' using errcode = '22023';
  end if;
  select version_id into current_version from public.airport_catalogue_pointer;
  if current_version is null then
    raise exception 'no airport catalogue is published' using errcode = 'GO080';
  end if;
  if q = '' then
    return jsonb_build_object('total', 0, 'results', '[]'::jsonb);
  end if;

  with scored as (
    select a.*,
      greatest(
        case when lower(a.iata_code) = q then 100
             when left(lower(a.iata_code), length(q)) = q then 80 else 0 end,
        case when lower(a.icao_code) = q then 90 else 0 end,
        case when left(lower(a.municipality), length(q)) = q then 60
             when length(q) >= 4 and strpos(lower(a.municipality), q) > 0 then 40 else 0 end,
        case when length(q) >= 4 and strpos(lower(a.name), q) > 0 then 20
             when left(lower(a.name), length(q)) = q then 20 else 0 end,
        case when a.country_code = upper(q) then 15
             when a.country_code = any (coalesce(p_country_codes, array[]::text[])) then 10 else 0 end
      ) as score
    from public.airports a
    where a.version_id = current_version and a.classification = 'commercial'
  ),
  matched as (select * from scored where score > 0),
  total as (select count(*) as n from matched)
  select jsonb_build_object(
    'total', (select n from total),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
        'iata', m.iata_code,
        'icao', m.icao_code,
        'name', m.name,
        'municipality', m.municipality,
        'countryCode', m.country_code,
        'regionCode', m.region_code,
        'type', m.airport_type,
        'latitude', m.latitude,
        'longitude', m.longitude,
        'timeZone', m.time_zone,
        'score', m.score
      ) order by m.score desc, m.type_rank, m.iata_code)
      from (select *, case airport_type when 'large_airport' then 0 when 'medium_airport' then 1 else 2 end as type_rank from matched order by score desc, type_rank, iata_code limit p_limit) m
    ), '[]'::jsonb)
  ) into answer;
  return answer;
end;
$$;

-- Published airports for a set of IATA codes (any classification), so labels can name airports the customer did not search.
create or replace function public.airport_lookup(p_codes text[])
returns jsonb
language plpgsql
stable
as $$
declare
  current_version uuid;
begin
  select version_id into current_version from public.airport_catalogue_pointer;
  if current_version is null then
    raise exception 'no airport catalogue is published' using errcode = 'GO080';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'iata', a.iata_code,
      'name', a.name,
      'municipality', a.municipality,
      'countryCode', a.country_code,
      'timeZone', a.time_zone,
      'commercial', a.classification = 'commercial'
    ) order by a.iata_code)
    from public.airports a
    where a.version_id = current_version and a.iata_code = any (coalesce(p_codes, array[]::text[]))
  ), '[]'::jsonb);
end;
$$;
