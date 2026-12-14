-- Milestone 4 (GO multi-product backend rebuild): car rental quotes, bookings, fleet availability and driver records.
-- Migration order: after 20261217000200_hotel_bookings.sql. Independent of the flight and hotel domain tables: it uses only
-- the shared pieces (application_holds, bookings, idempotency_records, profiles, currency_codes).
--
-- Everything here is development data. Providers, policies, locations, vehicles, fleet counts and prices are FIXTURES
-- (is_fixture must be true). They match packages/car-rentals/src/catalogue.ts, which the API integration test checks. No
-- rental provider is called, no vehicle is held at a branch, nothing is paid and nothing is confirmed.
--
-- Policy: driver eligibility (minimum age, licence-holding period, licence countries, additional driver limit, rental
-- length and branch hours) lives in car_rental_policies, one row per provider and vehicle class. Nothing is hardcoded as a
-- universal rule. The functions below read the policy that applies to the location and vehicle class.
--
-- Driver privacy: names, date of birth, licence number and licence dates are sealed by the API (PassengerVault, AES-256-GCM,
-- bound to booking and position) before they reach this database. Only derived facts (age at pickup, licence months at
-- pickup, licence country, validity on return, young driver flag) are stored in clear, so the policy can be enforced here.
--
-- Money: the database prices the rental from its own rates and records the breakdown. The API passes no amount.
-- Concurrency: quotes for one branch and vehicle class run under one transaction-scoped advisory lock, so two customers
-- cannot take the last vehicle. Availability is read after the lock, in the same transaction as the insert.
-- Idempotency: the product-neutral idempotency_records table. Scopes are car.* (the scope pattern allows letters and dots only).

-- 1. Providers and policies. Fixtures; immutable.
create table public.car_rental_providers (
  id          text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        text not null check (length(name) between 1 and 120),
  is_fixture  boolean not null default true check (is_fixture)
);

create table public.car_rental_policies (
  provider_id              text not null references public.car_rental_providers (id) on delete restrict,
  vehicle_class            text not null check (vehicle_class in ('economy', 'compact', 'suv', 'people_carrier')),
  min_driver_age           integer not null check (min_driver_age between 18 and 80),
  young_driver_max_age     integer check (young_driver_max_age is null or young_driver_max_age between 18 and 80), -- null: no young driver fee
  min_licence_months       integer not null check (min_licence_months between 0 and 600),
  licence_countries        text[] not null check (array_length(licence_countries, 1) between 1 and 10),
  max_additional_drivers   integer not null check (max_additional_drivers between 0 and 3),
  max_rental_days          integer not null check (max_rental_days between 1 and 28),
  max_advance_days         integer not null check (max_advance_days between 1 and 730),
  branch_open              text not null check (branch_open ~ '^([01][0-9]|2[0-3]):(00|30)$'),
  branch_close             text not null check (branch_close ~ '^([01][0-9]|2[0-3]):(00|30)$'),
  is_fixture               boolean not null default true check (is_fixture),
  primary key (provider_id, vehicle_class),
  constraint car_policy_young_band check (young_driver_max_age is null or young_driver_max_age >= min_driver_age),
  constraint car_policy_hours check (branch_open < branch_close)
);

-- 2. Locations, vehicles, fleet and prices. Fixtures; immutable.
create table public.car_locations (
  id                          text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  provider_id                 text not null references public.car_rental_providers (id) on delete restrict,
  name                        text not null check (length(name) between 1 and 160),
  country_code                char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  currency                    char(3) not null references public.currency_codes (code),
  city                        text not null check (length(city) between 1 and 80),
  time_zone                   text not null,
  one_way_fee_minor           bigint not null check (one_way_fee_minor >= 0),
  full_cover_per_day_minor    bigint not null check (full_cover_per_day_minor > 0),
  young_driver_per_day_minor  bigint not null check (young_driver_per_day_minor > 0),
  is_fixture                  boolean not null default true check (is_fixture)
);

create table public.car_models (
  id               text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name             text not null check (length(name) between 1 and 120),
  vehicle_class    text not null check (vehicle_class in ('economy', 'compact', 'suv', 'people_carrier')),
  transmission     text not null check (transmission in ('manual', 'automatic')),
  seats            integer not null check (seats between 1 and 9),
  luggage          integer not null check (luggage between 0 and 9),
  doors            integer not null check (doors between 2 and 5),
  fuel_policy      text not null check (length(fuel_policy) between 1 and 80),
  mileage_policy   text not null check (length(mileage_policy) between 1 and 80),
  is_fixture       boolean not null default true check (is_fixture)
);

create table public.car_model_prices (
  model_id           text not null references public.car_models (id) on delete restrict,
  currency           char(3) not null references public.currency_codes (code),
  daily_rate_minor   bigint not null check (daily_rate_minor > 0),
  deposit_minor      bigint not null check (deposit_minor > 0),
  excess_minor       bigint not null check (excess_minor > 0),
  primary key (model_id, currency)
);

create table public.car_fleet (
  location_id  text not null references public.car_locations (id) on delete restrict,
  model_id     text not null references public.car_models (id) on delete restrict,
  units        integer not null check (units between 0 and 100),
  is_fixture   boolean not null default true check (is_fixture),
  primary key (location_id, model_id)
);

insert into public.car_rental_providers (id, name) values ('fixture_provider', 'Development fixture provider');

insert into public.car_rental_policies (provider_id, vehicle_class, min_driver_age, young_driver_max_age, min_licence_months,
  licence_countries, max_additional_drivers, max_rental_days, max_advance_days, branch_open, branch_close) values
  ('fixture_provider', 'economy', 21, 24, 12, array['NG', 'GB'], 3, 28, 365, '06:00', '22:00'),
  ('fixture_provider', 'compact', 21, 24, 12, array['NG', 'GB'], 3, 28, 365, '06:00', '22:00'),
  ('fixture_provider', 'suv', 25, null, 24, array['NG', 'GB'], 3, 28, 365, '06:00', '22:00'),
  ('fixture_provider', 'people_carrier', 25, null, 24, array['NG', 'GB'], 2, 28, 365, '06:00', '22:00');

insert into public.car_locations (id, provider_id, name, country_code, currency, city, time_zone, one_way_fee_minor,
  full_cover_per_day_minor, young_driver_per_day_minor) values
  ('lagos_airport', 'fixture_provider', 'Lagos Murtala Muhammed Airport (fixture)', 'NG', 'NGN', 'Lagos', 'Africa/Lagos', 5000000, 1500000, 1000000),
  ('lagos_island', 'fixture_provider', 'Lagos Island City Branch (fixture)', 'NG', 'NGN', 'Lagos', 'Africa/Lagos', 3000000, 1500000, 1000000),
  ('london_stpancras', 'fixture_provider', 'London St Pancras Branch (fixture)', 'GB', 'GBP', 'London', 'Europe/London', 4000, 1200, 900);

insert into public.car_models (id, name, vehicle_class, transmission, seats, luggage, doors, fuel_policy, mileage_policy) values
  ('economy_manual', 'Economy manual (fixture)', 'economy', 'manual', 5, 2, 4, 'Full to full', 'Unlimited mileage'),
  ('compact_automatic', 'Compact automatic (fixture)', 'compact', 'automatic', 5, 2, 4, 'Full to full', 'Unlimited mileage'),
  ('suv_automatic', 'SUV automatic (fixture)', 'suv', 'automatic', 5, 3, 5, 'Full to full', 'Unlimited mileage'),
  ('people_carrier_automatic', 'People carrier automatic (fixture)', 'people_carrier', 'automatic', 7, 4, 5, 'Full to full', 'Unlimited mileage');

insert into public.car_model_prices (model_id, currency, daily_rate_minor, deposit_minor, excess_minor) values
  ('economy_manual', 'NGN', 4500000, 15000000, 50000000),
  ('economy_manual', 'GBP', 3500, 15000, 50000),
  ('compact_automatic', 'NGN', 7500000, 20000000, 60000000),
  ('compact_automatic', 'GBP', 5500, 20000, 60000),
  ('suv_automatic', 'NGN', 12000000, 35000000, 90000000),
  ('suv_automatic', 'GBP', 8000, 35000, 90000),
  ('people_carrier_automatic', 'NGN', 18000000, 45000000, 100000000),
  ('people_carrier_automatic', 'GBP', 9500, 45000, 100000);

insert into public.car_fleet (location_id, model_id, units) values
  ('lagos_airport', 'economy_manual', 2),
  ('lagos_airport', 'compact_automatic', 2),
  ('lagos_airport', 'suv_automatic', 1),
  ('lagos_island', 'compact_automatic', 1),
  ('lagos_island', 'people_carrier_automatic', 1),
  ('london_stpancras', 'economy_manual', 2),
  ('london_stpancras', 'suv_automatic', 1),
  ('london_stpancras', 'people_carrier_automatic', 1);

-- 3. Quotes. The quote id is the hold id, so one hold is one quote and one vehicle.
create table public.car_quotes (
  hold_id                uuid primary key references public.application_holds (id) on delete restrict,
  user_id                uuid not null references public.profiles (id) on delete restrict,
  location_id            text not null references public.car_locations (id) on delete restrict,
  return_location_id     text not null references public.car_locations (id) on delete restrict,
  model_id               text not null references public.car_models (id) on delete restrict,
  vehicle_class          text not null check (vehicle_class in ('economy', 'compact', 'suv', 'people_carrier')),
  pickup_at              timestamptz not null,
  return_at              timestamptz not null,
  billable_days          integer not null check (billable_days between 1 and 28),
  include_full_cover     boolean not null,
  one_way                boolean not null,
  young_driver_count     integer not null check (young_driver_count between 0 and 4),
  driver_facts           jsonb not null check (jsonb_typeof(driver_facts) = 'array' and jsonb_array_length(driver_facts) between 1 and 4),
  offer_snapshot         jsonb not null check (jsonb_typeof(offer_snapshot) = 'object'),
  currency               char(3) not null references public.currency_codes (code),
  amount_minor           bigint not null check (amount_minor > 0),
  breakdown              jsonb not null check (jsonb_typeof(breakdown) = 'array'),
  booking_id             uuid references public.bookings (id) on delete restrict,
  created_at             timestamptz not null default now(),
  constraint car_quotes_period check (return_at > pickup_at),
  constraint car_quotes_one_way check (one_way = (location_id <> return_location_id)),
  foreign key (location_id) references public.car_locations (id)
);
create index car_quotes_user_idx on public.car_quotes (user_id, created_at desc);

-- 4. Reservations: one row per quote, the vehicle's period at the pickup branch.
create table public.car_reservations (
  hold_id      uuid primary key references public.application_holds (id) on delete restrict,
  location_id  text not null references public.car_locations (id) on delete restrict,
  model_id     text not null references public.car_models (id) on delete restrict,
  period       tstzrange not null check (not isempty(period) and lower_inc(period) and not upper_inc(period))
);
create index car_reservations_branch_idx on public.car_reservations (location_id, model_id);

-- 5. Drivers of a booking. Sensitive fields are sealed by the API. Facts are clear so the policy can be enforced here.
create table public.car_booking_drivers (
  booking_id                   uuid not null references public.bookings (id) on delete restrict,
  position                     integer not null check (position between 1 and 4),
  role                         text not null check (role in ('lead', 'additional')),
  first_name_sealed            text not null check (length(first_name_sealed) between 1 and 2000),
  last_name_sealed             text not null check (length(last_name_sealed) between 1 and 2000),
  date_of_birth_sealed         text not null check (length(date_of_birth_sealed) between 1 and 2000),
  licence_number_sealed        text not null check (length(licence_number_sealed) between 1 and 2000),
  licence_issued_sealed        text not null check (length(licence_issued_sealed) between 1 and 2000),
  licence_expires_sealed       text not null check (length(licence_expires_sealed) between 1 and 2000),
  age_at_pickup                integer not null check (age_at_pickup between 18 and 120),
  licence_months_at_pickup     integer not null check (licence_months_at_pickup between 0 and 1200),
  licence_country              char(2) not null check (licence_country ~ '^[A-Z]{2}$'),
  licence_valid_on_return      boolean not null check (licence_valid_on_return),
  young_driver                 boolean not null,
  created_at                   timestamptz not null default now(),
  primary key (booking_id, position),
  constraint car_drivers_lead_first check ((position = 1) = (role = 'lead'))
);

-- 6. Triggers: fixtures are fixed; quotes change once; reservations and drivers are append-only.
create function public.car_records_refuse_change()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception '% is fixed or append-only', tg_table_name using errcode = 'check_violation';
end;
$$;

create function public.car_quotes_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.hold_id is distinct from old.hold_id or new.user_id is distinct from old.user_id
     or new.location_id is distinct from old.location_id or new.return_location_id is distinct from old.return_location_id
     or new.model_id is distinct from old.model_id or new.vehicle_class is distinct from old.vehicle_class
     or new.pickup_at is distinct from old.pickup_at or new.return_at is distinct from old.return_at
     or new.billable_days is distinct from old.billable_days or new.include_full_cover is distinct from old.include_full_cover
     or new.one_way is distinct from old.one_way or new.young_driver_count is distinct from old.young_driver_count
     or new.driver_facts is distinct from old.driver_facts or new.offer_snapshot is distinct from old.offer_snapshot
     or new.currency is distinct from old.currency or new.amount_minor is distinct from old.amount_minor
     or new.breakdown is distinct from old.breakdown or new.created_at is distinct from old.created_at then
    raise exception 'a car rental quote is fixed once created' using errcode = 'check_violation';
  end if;
  if old.booking_id is not null and new.booking_id is distinct from old.booking_id then
    raise exception 'a car rental quote is used by one booking only' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger car_quotes_guard_update
  before update on public.car_quotes
  for each row execute function public.car_quotes_guard_update();
create trigger car_quotes_refuse_delete
  before delete on public.car_quotes
  for each row execute function public.car_records_refuse_change();
create trigger car_reservations_append_only
  before update or delete on public.car_reservations
  for each row execute function public.car_records_refuse_change();
create trigger car_booking_drivers_append_only
  before update or delete on public.car_booking_drivers
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_providers
  before update or delete on public.car_rental_providers
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_policies
  before update or delete on public.car_rental_policies
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_locations
  before update or delete on public.car_locations
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_models
  before update or delete on public.car_models
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_prices
  before update or delete on public.car_model_prices
  for each row execute function public.car_records_refuse_change();
create trigger car_fixtures_fixed_fleet
  before update or delete on public.car_fleet
  for each row execute function public.car_records_refuse_change();

-- 7. Access. Only the service role (the API) reads or writes these tables.
alter table public.car_rental_providers enable row level security;
alter table public.car_rental_policies enable row level security;
alter table public.car_locations enable row level security;
alter table public.car_models enable row level security;
alter table public.car_model_prices enable row level security;
alter table public.car_fleet enable row level security;
alter table public.car_quotes enable row level security;
alter table public.car_reservations enable row level security;
alter table public.car_booking_drivers enable row level security;
revoke all on public.car_rental_providers, public.car_rental_policies, public.car_locations, public.car_models,
  public.car_model_prices, public.car_fleet, public.car_quotes, public.car_reservations, public.car_booking_drivers
  from anon, authenticated;
grant select on public.car_rental_providers, public.car_rental_policies, public.car_locations, public.car_models,
  public.car_model_prices, public.car_fleet to service_role;
grant select, insert, update on public.car_quotes to service_role;
grant select, insert on public.car_reservations, public.car_booking_drivers to service_role;

-- 8. Live reservations: the single rule for when a vehicle counts as taken.
create view public.car_live_reservations as
select r.hold_id, r.location_id, r.model_id, r.period
  from public.car_reservations r
  join public.application_holds h on h.id = r.hold_id
 where (h.status = 'active' and h.expires_at > now())
    or (h.status = 'converted' and exists (
         select 1 from public.bookings b
          where b.application_hold_id = h.id
            and b.booking_status not in ('cancelled', 'expired', 'failed')
            and not (b.booking_status = 'quoted' and b.hold_expires_at <= now())));

revoke all on public.car_live_reservations from public, anon, authenticated;
grant select on public.car_live_reservations to service_role;

-- 9. Functions.

-- A local date and time at a location, as an instant. Null when the location is unknown.
create function public.car_local_instant(p_location text, p_date date, p_time time)
returns timestamptz
language sql
stable
set search_path = public, pg_temp
as $$
  select (p_date + p_time) at time zone l.time_zone
    from public.car_locations l
   where l.id = p_location
$$;

-- The policy that applies to a location's provider and a model's vehicle class.
create function public.car_policy_for(p_location text, p_model text)
returns public.car_rental_policies
language sql
stable
set search_path = public, pg_temp
as $$
  select p.*
    from public.car_rental_policies p
    join public.car_locations l on l.provider_id = p.provider_id and l.id = p_location
    join public.car_models m on m.vehicle_class = p.vehicle_class and m.id = p_model
$$;

-- Vehicles of one model free at a branch for a period: fleet units less live overlapping reservations.
create function public.car_availability(p_location text, p_model text, p_pickup timestamptz, p_return timestamptz)
returns integer
language sql
stable
set search_path = public, pg_temp
as $$
  select greatest(
    coalesce((select sum(f.units) from public.car_fleet f where f.location_id = p_location and f.model_id = p_model), 0)
    - (select count(*) from public.car_live_reservations r
        where r.location_id = p_location and r.model_id = p_model
          and r.period && tstzrange(p_pickup, p_return, '[)')),
    0)::integer
$$;

-- Checks and normalises driver facts against the policy. Raises GO050 when a driver is not eligible and GO060 when the
-- shape is wrong. The lead must come first, so position 1 is always the lead renter. Returns the normalised array, which
-- is compared on booking so the drivers cannot change after the hold is made.
create function public.car_normalise_facts(p_policy public.car_rental_policies, p_drivers jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_out jsonb;
  v_count integer;
begin
  if jsonb_typeof(p_drivers) is distinct from 'array' then
    raise exception 'drivers must be a list' using errcode = 'GO060';
  end if;
  v_count := jsonb_array_length(p_drivers);
  if v_count < 1 or v_count > 4 then
    raise exception 'between one and four drivers' using errcode = 'GO050';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_drivers) d
     where jsonb_typeof(d) is distinct from 'object'
        or d->>'role' is null or d->>'role' not in ('lead', 'additional')
        or jsonb_typeof(d->'ageAtPickup') is distinct from 'number'
        or jsonb_typeof(d->'licenceMonthsAtPickup') is distinct from 'number'
        or jsonb_typeof(d->'licenceValidOnReturn') is distinct from 'boolean'
        or d->>'licenceCountry' is null
  ) then
    raise exception 'driver facts are incomplete' using errcode = 'GO060';
  end if;
  if (p_drivers->0->>'role') is distinct from 'lead'
     or (select count(*) from jsonb_array_elements(p_drivers) d where d->>'role' = 'lead') <> 1
     or (select count(*) from jsonb_array_elements(p_drivers) d where d->>'role' = 'additional') > p_policy.max_additional_drivers then
    raise exception 'one lead renter first, then no more than the additional driver limit' using errcode = 'GO050';
  end if;

  select jsonb_agg(jsonb_build_object(
           'role', d->>'role',
           'ageAtPickup', (d->>'ageAtPickup')::integer,
           'licenceMonthsAtPickup', (d->>'licenceMonthsAtPickup')::integer,
           'licenceCountry', d->>'licenceCountry',
           'licenceValidOnReturn', (d->>'licenceValidOnReturn')::boolean,
           'youngDriver', p_policy.young_driver_max_age is not null
                          and (d->>'ageAtPickup')::integer between p_policy.min_driver_age and p_policy.young_driver_max_age
         ) order by ord)
    into v_out
    from jsonb_array_elements(p_drivers) with ordinality as t(d, ord);

  if exists (
    select 1 from jsonb_array_elements(v_out) d
     where (d->>'ageAtPickup')::integer < p_policy.min_driver_age
        or (d->>'licenceMonthsAtPickup')::integer < p_policy.min_licence_months
        or not (d->>'licenceCountry' = any (p_policy.licence_countries))
        or not (d->>'licenceValidOnReturn')::boolean
  ) then
    raise exception 'a driver does not meet this rental''s requirements' using errcode = 'GO050';
  end if;
  return v_out;
end;
$$;

-- Live catalogue for the API: providers, locations, vehicles, prices, fleet and policies, read from these tables.
create function public.app_car_catalogue()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'providers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.id), '[]'::jsonb)
                    from public.car_rental_providers p),
    'locations', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', l.id, 'providerId', l.provider_id, 'name', l.name, 'countryCode', l.country_code,
                    'currency', l.currency, 'city', l.city, 'timeZone', l.time_zone, 'oneWayFeeMinor', l.one_way_fee_minor,
                    'fullCoverPerDayMinor', l.full_cover_per_day_minor, 'youngDriverPerDayMinor', l.young_driver_per_day_minor)
                  order by l.id), '[]'::jsonb) from public.car_locations l),
    'models', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', m.id, 'name', m.name, 'category', m.vehicle_class, 'transmission', m.transmission,
                 'seats', m.seats, 'luggage', m.luggage, 'doors', m.doors,
                 'fuelPolicy', m.fuel_policy, 'mileagePolicy', m.mileage_policy,
                 'prices', (select coalesce(jsonb_agg(jsonb_build_object(
                              'currency', p.currency, 'dailyRateMinor', p.daily_rate_minor,
                              'depositMinor', p.deposit_minor, 'excessMinor', p.excess_minor) order by p.currency), '[]'::jsonb)
                              from public.car_model_prices p where p.model_id = m.id))
               order by m.id), '[]'::jsonb) from public.car_models m),
    'fleet', (select coalesce(jsonb_agg(jsonb_build_object('locationId', f.location_id, 'modelId', f.model_id, 'units', f.units)
                order by f.location_id, f.model_id), '[]'::jsonb) from public.car_fleet f),
    'policies', (select coalesce(jsonb_agg(jsonb_build_object(
                   'providerId', p.provider_id, 'vehicleClass', p.vehicle_class, 'minDriverAge', p.min_driver_age,
                   'youngDriverMaxAge', p.young_driver_max_age, 'minLicenceMonths', p.min_licence_months,
                   'licenceCountries', to_jsonb(p.licence_countries), 'maxAdditionalDrivers', p.max_additional_drivers,
                   'maxRentalDays', p.max_rental_days, 'maxAdvanceDays', p.max_advance_days,
                   'branchOpen', p.branch_open, 'branchClose', p.branch_close)
                 order by p.provider_id, p.vehicle_class), '[]'::jsonb) from public.car_rental_policies p)
  )
$$;

-- Free vehicles of every model at a branch for a local pickup and return. Locked by the same key as a quote, so a search
-- answer is never older than the lock it reads under.
create function public.app_car_availability(p_location text, p_pickup_date date, p_pickup_time time, p_return_date date, p_return_time time)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('modelId', m.id, 'units', coalesce(f.units, 0),
                   'free', public.car_availability(p_location, m.id,
                             public.car_local_instant(p_location, p_pickup_date, p_pickup_time),
                             public.car_local_instant(p_location, p_return_date, p_return_time)))
                 order by m.id), '[]'::jsonb)
    from public.car_models m
    left join public.car_fleet f on f.model_id = m.id and f.location_id = p_location
   where exists (select 1 from public.car_fleet x where x.location_id = p_location and x.model_id = m.id)
$$;

-- Creates a quote: an application hold, one reservation for the pickup period, and the database-priced rental. Refuses
-- with GO040 when no vehicle of the model is free. The branch and model are locked for the rest of the transaction.
create function public.app_car_quote_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_offer_ref text,
  p_offer_snapshot jsonb,
  p_location text,
  p_return_location text,
  p_model text,
  p_pickup_date date,
  p_pickup_time time,
  p_return_date date,
  p_return_time time,
  p_full_cover boolean,
  p_drivers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_loc public.car_locations;
  v_ret public.car_locations;
  v_model public.car_models;
  v_policy public.car_rental_policies;
  v_price public.car_model_prices;
  v_hold public.application_holds;
  v_pickup timestamptz;
  v_return timestamptz;
  v_days integer;
  v_facts jsonb;
  v_young integer;
  v_one_way boolean;
  v_lines jsonb := '[]'::jsonb;
  v_amount bigint;
  v_free integer;
begin
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  v_replay := public.idempotent_replay(p_user, 'car.quote.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('quoteId', v_replay, 'replayed', true);
  end if;

  select * into v_loc from public.car_locations where id = p_location;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into v_ret from public.car_locations where id = p_return_location;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into v_model from public.car_models where id = p_model;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  v_policy := public.car_policy_for(p_location, p_model);
  if v_policy.provider_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into v_price from public.car_model_prices where model_id = p_model and currency = v_loc.currency;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;

  if v_ret.country_code <> v_loc.country_code then
    raise exception 'one-way rentals must stay in one country' using errcode = 'GO060';
  end if;
  if p_pickup_time < v_policy.branch_open::time or p_pickup_time > v_policy.branch_close::time
     or p_return_time < v_policy.branch_open::time or p_return_time > v_policy.branch_close::time
     or extract(minute from p_pickup_time)::integer not in (0, 30) or extract(minute from p_return_time)::integer not in (0, 30)
     or extract(second from p_pickup_time) <> 0 or extract(second from p_return_time) <> 0 then
    raise exception 'branch times are out of range' using errcode = 'GO060';
  end if;

  v_pickup := public.car_local_instant(p_location, p_pickup_date, p_pickup_time);
  v_return := public.car_local_instant(p_return_location, p_return_date, p_return_time);
  if v_pickup <= now() then
    raise exception 'pickup must be in the future' using errcode = 'GO060';
  end if;
  if v_return <= v_pickup then
    raise exception 'the return must follow the pickup' using errcode = 'GO060';
  end if;
  if p_pickup_date > (now() at time zone v_loc.time_zone)::date + v_policy.max_advance_days then
    raise exception 'the pickup is too far ahead' using errcode = 'GO060';
  end if;

  v_days := greatest(1, ceil(extract(epoch from (v_return - v_pickup)) / 86400))::integer;
  if v_days > v_policy.max_rental_days then
    raise exception 'the rental is too long' using errcode = 'GO060';
  end if;

  v_facts := public.car_normalise_facts(v_policy, p_drivers);
  select count(*) into v_young from jsonb_array_elements(v_facts) d where (d->>'youngDriver')::boolean;
  v_one_way := p_location <> p_return_location;

  v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', 'daily_rate',
    'label', v_days || case when v_days = 1 then ' day' else ' days' end || ' at the daily rate',
    'amountMinor', v_price.daily_rate_minor * v_days));
  if p_full_cover then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', 'full_cover', 'label', 'Full cover insurance',
      'amountMinor', v_loc.full_cover_per_day_minor * v_days));
  end if;
  if v_young > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', 'young_driver', 'label', 'Young driver fee',
      'amountMinor', v_loc.young_driver_per_day_minor * v_days));
  end if;
  if v_one_way then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', 'one_way_fee', 'label', 'One-way rental fee',
      'amountMinor', v_loc.one_way_fee_minor));
  end if;
  select sum((l->>'amountMinor')::bigint) into v_amount from jsonb_array_elements(v_lines) l;

  -- One decision at a time per branch and vehicle model: the availability read sees every quote committed before it.
  perform pg_advisory_xact_lock(hashtextextended('car-model:' || p_location || ':' || p_model, 0));
  v_free := public.car_availability(p_location, p_model, v_pickup, v_return);
  if v_free < 1 then
    raise exception 'no vehicle of this model is free for the period' using errcode = 'GO040';
  end if;

  insert into public.application_holds (user_id, product_type, offer_ref)
    values (p_user, 'car_rental', p_offer_ref)
    returning * into v_hold;

  insert into public.car_quotes (hold_id, user_id, location_id, return_location_id, model_id, vehicle_class, pickup_at, return_at,
                                 billable_days, include_full_cover, one_way, young_driver_count, driver_facts, offer_snapshot,
                                 currency, amount_minor, breakdown)
    values (v_hold.id, p_user, p_location, p_return_location, p_model, v_model.vehicle_class, v_pickup, v_return,
            v_days, p_full_cover, v_one_way, v_young, v_facts, p_offer_snapshot,
            v_loc.currency, v_amount, v_lines);

  insert into public.car_reservations (hold_id, location_id, model_id, period)
    values (v_hold.id, p_location, p_model, tstzrange(v_pickup, v_return, '[)'));

  insert into public.idempotency_records (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'car.quote.create', p_key, p_hash, v_hold.id);

  return jsonb_build_object('quoteId', v_hold.id, 'expiresAtUtc', v_hold.expires_at, 'currency', v_loc.currency,
                            'amountMinor', v_amount, 'replayed', false);
end;
$$;

create function public.app_car_quote_get(p_user uuid, p_quote uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'quoteId', q.hold_id,
    'status', case when q.booking_id is not null then 'booked'
                   when h.status = 'active' and h.expires_at > now() then 'held'
                   else 'expired' end,
    'expiresAtUtc', h.expires_at,
    'currency', q.currency,
    'amountMinor', q.amount_minor,
    'breakdown', q.breakdown,
    'rental', jsonb_build_object('locationId', q.location_id, 'returnLocationId', q.return_location_id,
                                 'modelId', q.model_id, 'vehicleClass', q.vehicle_class,
                                 'pickupAtUtc', q.pickup_at, 'returnAtUtc', q.return_at,
                                 'billableDays', q.billable_days, 'includeFullCover', q.include_full_cover,
                                 'oneWay', q.one_way, 'youngDriverCount', q.young_driver_count,
                                 'driverCount', jsonb_array_length(q.driver_facts)),
    'offer', q.offer_snapshot,
    'bookingId', q.booking_id
  )
  from public.car_quotes q
  join public.application_holds h on h.id = q.hold_id
  where q.hold_id = p_quote and q.user_id = p_user
$$;

-- Creates a booking from a live quote. The drivers arrive with their sealed fields and their facts. The facts must match
-- the quote exactly (GO050 otherwise), so the drivers cannot change after the hold. The hold converts in this transaction.
create function public.app_car_booking_create(
  p_user uuid,
  p_key text,
  p_hash text,
  p_booking_id uuid,
  p_quote uuid,
  p_drivers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_replay uuid;
  v_quote public.car_quotes;
  v_policy public.car_rental_policies;
  v_hold public.application_holds;
  v_facts_input jsonb;
  v_facts jsonb;
begin
  v_replay := public.idempotent_replay(p_user, 'car.booking.create', p_key, p_hash);
  if v_replay is not null then
    return jsonb_build_object('bookingId', v_replay, 'replayed', true);
  end if;

  select * into v_quote from public.car_quotes where hold_id = p_quote and user_id = p_user for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if v_quote.booking_id is not null then
    raise exception 'quote already used' using errcode = 'GO011';
  end if;

  v_policy := public.car_policy_for(v_quote.location_id, v_quote.model_id);
  -- The fact fields only: sealed fields never reach the policy check.
  select jsonb_agg(jsonb_build_object('role', d->>'role', 'ageAtPickup', d->'ageAtPickup',
                                      'licenceMonthsAtPickup', d->'licenceMonthsAtPickup',
                                      'licenceCountry', d->>'licenceCountry', 'licenceValidOnReturn', d->'licenceValidOnReturn')
                         order by ord)
    into v_facts_input
    from jsonb_array_elements(case when jsonb_typeof(p_drivers) = 'array' then p_drivers else '[]'::jsonb end) with ordinality as t(d, ord);
  v_facts := public.car_normalise_facts(v_policy, v_facts_input);
  if v_facts is distinct from v_quote.driver_facts then
    raise exception 'the drivers do not match this quote' using errcode = 'GO050';
  end if;

  -- Refuses an expired or closed hold with GO010. Nothing below runs in that case.
  begin
    v_hold := public.app_hold_close(p_quote, 'converted');
  exception when check_violation then
    raise exception 'the price hold has expired' using errcode = 'GO010';
  end;

  insert into public.bookings (id, user_id, booking_status, product_type, display_currency, display_amount_minor,
                               offer_snapshot, application_hold_id, hold_expires_at)
    values (p_booking_id, p_user, 'draft', 'car_rental', v_quote.currency, v_quote.amount_minor,
            v_quote.offer_snapshot, p_quote, v_hold.expires_at);

  update public.bookings
     set booking_status = 'quoted',
         quoted_at = now(),
         status_reason = 'Vehicle held. Not paid and not confirmed by the rental provider yet.',
         updated_at = now()
   where id = p_booking_id;

  -- Facts come from the normalised list (the database's own reading of the policy). Only the sealed fields come from the
  -- request, matched to the facts by position.
  insert into public.car_booking_drivers (booking_id, position, role, first_name_sealed, last_name_sealed, date_of_birth_sealed,
                                          licence_number_sealed, licence_issued_sealed, licence_expires_sealed,
                                          age_at_pickup, licence_months_at_pickup, licence_country, licence_valid_on_return, young_driver)
    select p_booking_id, f.ord::integer, f.fact->>'role', s.sealed->>'firstNameSealed', s.sealed->>'lastNameSealed',
           s.sealed->>'dateOfBirthSealed', s.sealed->>'licenceNumberSealed', s.sealed->>'licenceIssuedSealed',
           s.sealed->>'licenceExpiresSealed',
           (f.fact->>'ageAtPickup')::integer, (f.fact->>'licenceMonthsAtPickup')::integer, f.fact->>'licenceCountry',
           (f.fact->>'licenceValidOnReturn')::boolean, (f.fact->>'youngDriver')::boolean
      from jsonb_array_elements(v_facts) with ordinality as f(fact, ord)
      join jsonb_array_elements(p_drivers) with ordinality as s(sealed, ord) on s.ord = f.ord;

  update public.car_quotes set booking_id = p_booking_id where hold_id = p_quote;

  insert into public.idempotency_records (user_id, scope, idempotency_key, request_hash, result_id)
    values (p_user, 'car.booking.create', p_key, p_hash, p_booking_id);

  return jsonb_build_object('bookingId', p_booking_id, 'holdExpiresAtUtc', v_hold.expires_at, 'replayed', false);
end;
$$;

-- The trip view. The lead renter's name is returned sealed; the API opens it for the owner only. No other driver field
-- is returned, and no licence detail at all.
create function public.car_trip_json(p_booking uuid)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id,
    'productType', 'car_rental',
    'status', b.booking_status,
    'statusReason', b.status_reason,
    'quotedAtUtc', b.quoted_at,
    'holdExpiresAtUtc', b.hold_expires_at,
    'currency', b.display_currency,
    'amountMinor', b.display_amount_minor,
    'offer', b.offer_snapshot,
    'createdAtUtc', b.created_at,
    'rental', jsonb_build_object('locationId', q.location_id, 'pickupLocation', pl.name,
                                 'returnLocationId', q.return_location_id, 'returnLocation', rl.name,
                                 'modelId', q.model_id, 'modelName', m.name, 'vehicleClass', q.vehicle_class,
                                 'pickupAtUtc', q.pickup_at, 'returnAtUtc', q.return_at, 'billableDays', q.billable_days,
                                 'includeFullCover', q.include_full_cover, 'oneWay', q.one_way,
                                 'youngDriverCount', q.young_driver_count),
    'breakdown', q.breakdown,
    'driverCount', (select count(*) from public.car_booking_drivers d where d.booking_id = b.id),
    'leadDriver', (select jsonb_build_object('firstNameSealed', d.first_name_sealed, 'lastNameSealed', d.last_name_sealed)
                     from public.car_booking_drivers d where d.booking_id = b.id and d.position = 1)
  )
  from public.bookings b
  join public.car_quotes q on q.booking_id = b.id
  join public.car_locations pl on pl.id = q.location_id
  join public.car_locations rl on rl.id = q.return_location_id
  join public.car_models m on m.id = q.model_id
  where b.id = p_booking
$$;

create function public.app_car_trips(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(t.trip order by t.created_at desc), '[]'::jsonb)
  from (
    select b.created_at, public.car_trip_json(b.id) as trip
    from public.bookings b
    where b.user_id = p_user and b.product_type = 'car_rental'
  ) t
$$;

create function public.app_car_trip(p_user uuid, p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.car_trip_json(b.id)
  from public.bookings b
  where b.id = p_booking and b.user_id = p_user and b.product_type = 'car_rental'
$$;

-- Cancels an unpaid, held car rental. Nothing is paid and nothing is confirmed, so nothing is owed.
create function public.app_car_booking_cancel(p_user uuid, p_booking uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_booking public.bookings%rowtype;
begin
  select * into v_booking
    from public.bookings
   where id = p_booking and user_id = p_user and product_type = 'car_rental'
     for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.booking_status = 'cancelled' then
    return jsonb_build_object('bookingId', p_booking, 'status', 'cancelled', 'changed', false);
  end if;
  if v_booking.booking_status <> 'quoted' then
    raise exception 'This booking can no longer be cancelled here' using errcode = 'GO030';
  end if;

  update public.bookings
     set booking_status = 'cancelled',
         status_reason = 'You cancelled this vehicle hold. Nothing was paid or confirmed with the rental provider.',
         updated_at = now()
   where id = p_booking;

  return jsonb_build_object('bookingId', p_booking, 'status', 'cancelled', 'changed', true);
end;
$$;

-- Expiry for car rental bookings: expires due holds, then moves quoted car rentals whose hold has passed to 'expired'.
create function public.app_car_expire(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_holds integer;
  v_bookings integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'p_limit must be between 1 and 1000' using errcode = 'invalid_parameter_value';
  end if;

  v_holds := public.app_hold_expire_due(p_limit);

  with due as (
    select b.id
    from public.bookings b
    where b.product_type = 'car_rental' and b.booking_status = 'quoted' and b.hold_expires_at <= now()
    order by b.hold_expires_at, b.id
    limit p_limit
    for update skip locked
  ),
  expired as (
    update public.bookings b
       set booking_status = 'expired',
           status_reason = 'The vehicle hold expired before payment. Search again for current vehicles.',
           updated_at = now()
      from due
     where b.id = due.id
    returning b.id
  )
  select count(*) into v_bookings from expired;

  return jsonb_build_object('holdsExpired', v_holds, 'bookingsExpired', v_bookings);
end;
$$;

revoke all on function public.car_local_instant(text, date, time) from public, anon, authenticated;
revoke all on function public.car_policy_for(text, text) from public, anon, authenticated;
revoke all on function public.car_availability(text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.car_normalise_facts(public.car_rental_policies, jsonb) from public, anon, authenticated;
revoke all on function public.app_car_catalogue() from public, anon, authenticated;
revoke all on function public.app_car_availability(text, date, time, date, time) from public, anon, authenticated;
revoke all on function public.app_car_quote_create(uuid, text, text, text, jsonb, text, text, text, date, time, date, time, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.app_car_quote_get(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_car_booking_create(uuid, text, text, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.car_trip_json(uuid) from public, anon, authenticated;
revoke all on function public.app_car_trips(uuid) from public, anon, authenticated;
revoke all on function public.app_car_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_car_booking_cancel(uuid, uuid) from public, anon, authenticated;
revoke all on function public.app_car_expire(integer) from public, anon, authenticated;
grant execute on function public.app_car_catalogue() to service_role;
grant execute on function public.app_car_availability(text, date, time, date, time) to service_role;
grant execute on function public.app_car_quote_create(uuid, text, text, text, jsonb, text, text, text, date, time, date, time, boolean, jsonb) to service_role;
grant execute on function public.app_car_quote_get(uuid, uuid) to service_role;
grant execute on function public.app_car_booking_create(uuid, text, text, uuid, uuid, jsonb) to service_role;
grant execute on function public.app_car_trips(uuid) to service_role;
grant execute on function public.app_car_trip(uuid, uuid) to service_role;
grant execute on function public.app_car_booking_cancel(uuid, uuid) to service_role;
grant execute on function public.app_car_expire(integer) to service_role;
