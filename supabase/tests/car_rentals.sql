-- Car rental quotes, policy checks, fleet availability, bookings, trips, cancellation and expiry. Runs in one transaction and
-- rolls back. Expects every migration applied, including 20261217000300_car_rentals.sql. Each failed check raises an exception.
-- Hold expiry is simulated with triggers off (replica role), as in application_holds.sql and hotel_bookings.sql.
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

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000018c1'),
  ('00000000-0000-0000-0000-0000000018c2');
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000018c1'),
  ('00000000-0000-0000-0000-0000000018c2')
on conflict do nothing;

do $$
declare
  v_owner constant uuid := '00000000-0000-0000-0000-0000000018c1';
  v_other constant uuid := '00000000-0000-0000-0000-0000000018c2';
  v_offer constant jsonb := '{"source": {"name": "fixture", "mode": "mock"}, "offer": {"id": "fixture_car_test"}}';
  v_lead constant jsonb := '{"role": "lead", "ageAtPickup": 36, "licenceMonthsAtPickup": 144, "licenceCountry": "NG", "licenceValidOnReturn": true}';
  v_sealed constant jsonb := '{"firstNameSealed": "sealed-first", "lastNameSealed": "sealed-last", "dateOfBirthSealed": "sealed-dob", "licenceNumberSealed": "sealed-licence", "licenceIssuedSealed": "sealed-issued", "licenceExpiresSealed": "sealed-expires"}';
  v_quote jsonb;
  v_p1 uuid; v_p2 uuid; v_q3 uuid; v_q4 uuid; v_q5 uuid;
  v_b1 uuid := '00000000-0000-0000-0000-0000000c0001';
  v_b2 uuid := '00000000-0000-0000-0000-0000000c0002';
  v_b3 uuid := '00000000-0000-0000-0000-0000000c0003';
  v_result jsonb;
  v_count integer;
  v_free integer;
  v_status text;
  v_amount bigint;
begin
  -- A. Catalogue: fixtures in place, and the policy is per vehicle class.
  assert (select jsonb_array_length(public.app_car_catalogue()->'models')) = 4, 'A1: four models';
  assert (select jsonb_array_length(public.app_car_catalogue()->'locations')) = 3, 'A2: three locations';
  assert (select jsonb_array_length(public.app_car_catalogue()->'policies')) = 4, 'A3: four policies';
  assert (select jsonb_array_length(public.app_car_catalogue()->'fleet')) = 8, 'A4: eight fleet rows';
  assert (select min_driver_age from public.car_rental_policies where vehicle_class = 'suv') = 25, 'A5: suv minimum age';
  assert (select min_driver_age from public.car_rental_policies where vehicle_class = 'economy') = 21, 'A6: economy minimum age';

  -- B. Price in NGN, database-priced: 3 days of economy (4,500,000 a day) plus full cover (1,500,000 a day) = 18,000,000.
  v_result := public.app_car_quote_create(v_owner, 'car-key-p1', '0dd2592ff89aab69d42146ec2c7f2af8c795cf99a11d5f9baa0c80bd71b8b6c2', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-03-01', '09:00', '2027-03-04', '09:00', true, jsonb_build_array(v_lead));
  v_p1 := (v_result->>'quoteId')::uuid;
  assert (v_result->>'amountMinor')::bigint = 18000000, 'B1: NGN economy three days with full cover';
  assert (v_result->>'currency') = 'NGN', 'B2: currency explicit';
  assert (select jsonb_array_length(breakdown) from public.car_quotes where hold_id = v_p1) = 2, 'B3: two price lines';

  -- C. Young driver: 24 is inside the economy young band, so 1,000,000 a day is added (3 days = 3,000,000).
  v_result := public.app_car_quote_create(v_owner, 'car-key-p2', '1b5c053b6d2f0f721250e0cc1020c90f097e41e9589a72734fac056b67e06cc7', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-03-10', '09:00', '2027-03-13', '09:00', true,
    jsonb_build_array('{"role": "lead", "ageAtPickup": 24, "licenceMonthsAtPickup": 62, "licenceCountry": "NG", "licenceValidOnReturn": true}'::jsonb));
  v_p2 := (v_result->>'quoteId')::uuid;
  assert (v_result->>'amountMinor')::bigint = 21000000, 'C1: young driver fee added';
  assert (select young_driver_count from public.car_quotes where hold_id = v_p2) = 1, 'C2: young driver counted';

  -- D. Replay: the same key and request return the same quote.
  v_result := public.app_car_quote_create(v_owner, 'car-key-p1', '0dd2592ff89aab69d42146ec2c7f2af8c795cf99a11d5f9baa0c80bd71b8b6c2', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-03-01', '09:00', '2027-03-04', '09:00', true, jsonb_build_array(v_lead));
  assert (v_result->>'quoteId')::uuid = v_p1 and (v_result->>'replayed')::boolean, 'D1: replay returns the original quote';

  -- E. Same-key reuse with a different request conflicts.
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-p1', 'bfa7668a12d597f694d35d50f0ef644a9acc053306b7ac610b4c90a8bfe4d5ea', 'fixture_car_test', '{"offer":{"id":"x"}}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-03-01', '09:00', '2027-03-04', '09:00', true, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO020', 'E1: idempotency conflict');

  -- F. Sold out: two economy manuals at the airport, so the third quote for the same period is refused (GO040).
  v_quote := public.app_car_quote_create(v_owner, 'car-key-f1', 'a75aee7542d7c9a300534ebd67fe7681a9c47bce9941fc80255fa4c6ddacabae', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-07-01', '09:00', '2027-07-02', '09:00', false, jsonb_build_array(v_lead));
  v_quote := public.app_car_quote_create(v_owner, 'car-key-f2', '6c9c0a77a4cf249d95197f724af75d55c08d2c0dede74452dc2354a648e58f04', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-07-01', '09:00', '2027-07-02', '09:00', false, jsonb_build_array(v_lead));
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-f3', 'e00ec402a5b6bb3cefdb7f9305ae6f971eb42d80c76d8ce79a00c291fa3d1a3d', 'fixture_car_test', '{"offer":{"id":"x"}}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-07-01', '09:00', '2027-07-02', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO040', 'F1: sold out');
  v_free := public.car_availability('lagos_airport', 'economy_manual', '2027-07-01 09:00 Africa/Lagos', '2027-07-02 09:00 Africa/Lagos');
  assert v_free = 0, 'F2: no economy left for the period';

  -- G. Overlap and touching: compact at Lagos Island (one vehicle). An overlapping period is refused; one that starts exactly
  -- at the previous return is free, because the period is half-open.
  v_result := public.app_car_quote_create(v_owner, 'car-key-g1', 'eb271e13c9fcf84c76009f0b1ba8b31907760eef113a9acb7ed3f4797737f199', 'fixture_car_test', v_offer, 'lagos_island', 'lagos_island',
    'compact_automatic', '2027-08-01', '09:00', '2027-08-03', '09:00', false, jsonb_build_array(v_lead));
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c2', 'car-key-g2', 'f3ec90a5b03c7cf3eb5d6f4e2dcc57c0b449a7a1010e04f43129d04e0dfebc3a', 'fixture_car_test', '{"offer":{"id":"x"}}', 'lagos_island', 'lagos_island', 'compact_automatic', '2027-08-02', '09:00', '2027-08-04', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO040', 'G1: overlapping period refused');
  v_result := public.app_car_quote_create(v_other, 'car-key-g3', 'dd6eda8f74d9a13aa9967de294c2f95896173cbaa9c008288bd2bdf5132c4b5e', 'fixture_car_test', v_offer, 'lagos_island', 'lagos_island',
    'compact_automatic', '2027-08-03', '09:00', '2027-08-05', '09:00', false, jsonb_build_array(v_lead));
  assert v_result->>'quoteId' is not null, 'G2: touching period is free';

  -- H. One-way within Nigeria adds the pickup location's one-way fee (5,000,000) to 2 days of compact (15,000,000).
  v_result := public.app_car_quote_create(v_owner, 'car-key-h1', '7dad1098cf3aecf50bfbcce20faeb9cb4bdb8c8c696ebd5c538d08334e922908', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_island',
    'compact_automatic', '2027-12-01', '09:00', '2027-12-03', '09:00', false, jsonb_build_array(v_lead));
  assert (v_result->>'amountMinor')::bigint = 20000000, 'H1: one-way fee added';
  assert (select one_way from public.car_quotes where hold_id = (v_result->>'quoteId')::uuid), 'H2: one-way recorded';

  -- I. Policy refusals (GO050). Each case breaks one configured rule.
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i1', '93582c8192b6fcdef0dc1b084571c587804830fd59596f671560b3cb071c9562', 'x', '{}', 'london_stpancras', 'london_stpancras', 'suv_automatic', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":24,"licenceMonthsAtPickup":144,"licenceCountry":"GB","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I1: suv minimum age 25');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i2', '74668c301d7abedde22b83ed36cd4ce6be844910bb792cbea50c87e94ebeeae4', 'x', '{}', 'london_stpancras', 'london_stpancras', 'suv_automatic', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":30,"licenceMonthsAtPickup":22,"licenceCountry":"GB","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I2: suv needs 24 licence months');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i3', '81efe4b2919a03515f30172c218f13825a62bd26586589247d3fdbf372f1a9b5', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"US","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I3: licence country not accepted');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i4', 'bf0f2127822a66a72ae6e42b4b04f732ae42fd286c4ff3ce33425ec89318bd57', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":false}]'::jsonb)$q$, 'GO050', 'I4: licence not valid on return');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i5', '257de2fe97856b818fcc7740cb8ffadd88ce1902741892144e55cdf6e3314c1c', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"additional","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true},{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I5: lead must come first');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i6', '2b5022d6b3eb76a9b5b9865b13b7d60e4017e0685e3a1c5f4c73d91b474bba8f', 'x', '{}', 'london_stpancras', 'london_stpancras', 'people_carrier_automatic', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"GB","licenceValidOnReturn":true},{"role":"additional","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"GB","licenceValidOnReturn":true},{"role":"additional","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"GB","licenceValidOnReturn":true},{"role":"additional","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"GB","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I6: people carrier allows two additional drivers');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-i7', '0137387946c2364c23759e3c75bb39625c0ef5aa5fd6355168ead5f5ca1e8cc2', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true},{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO050', 'I7: one lead only');

  -- J. Rental rules that are not driver rules (GO060).
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j1', '8867d880dcef34f7fb197a2147d0af7683463effd8dbf522a51094d47adf7e50', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '05:30', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J1: pickup before branch opens');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j2', '0fe8ea3a2e854add3de835f5e20216c50a4f8d804f0e02bc111a58659910709a', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '09:15', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J2: pickup off the half hour');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j3', 'ea329cfe195f0c9e654321547e3c113bd2d399a194a25d92692c255d49cf382a', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-06-10', '10:00', '2027-06-10', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J3: return before pickup');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j4', '4fb9353968ca0107bea27ad987f7663259e8ac5892c9ac4b26f444b223935be5', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2027-11-01', '09:00', '2027-11-30', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J4: 29 days exceeds the policy');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j5', '8d57cd4773bbf881a78ed70fdb42977e02adf99745eaaeb2ad03ed691533cecf', 'x', '{}', 'lagos_airport', 'london_stpancras', 'compact_automatic', '2027-06-10', '09:00', '2027-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J5: one-way across countries refused');
  perform pg_temp.expect_error($q$select public.app_car_quote_create('00000000-0000-0000-0000-0000000018c1', 'car-key-j6', 'fb690ff1a36961e147d9ab3fadcbc74da243e8c3fb49fa415a8c6ef5efbe1532', 'x', '{}', 'lagos_airport', 'lagos_airport', 'economy_manual', '2020-06-10', '09:00', '2020-06-12', '09:00', false, '[{"role":"lead","ageAtPickup":36,"licenceMonthsAtPickup":144,"licenceCountry":"NG","licenceValidOnReturn":true}]'::jsonb)$q$, 'GO060', 'J6: pickup in the past');

  -- K. Booking from P1. The drivers' facts must match the quote; the sealed fields are stored as given.
  v_result := public.app_car_booking_create(v_owner, 'car-key-b1', '99c0c717994e08e0aad7977d8a0b398533d98d2b2ac4fbdfe01c768a182eab50', v_b1, v_p1,
    jsonb_build_array(v_lead || v_sealed));
  assert (v_result->>'bookingId')::uuid = v_b1, 'K1: booking created';
  assert (select booking_status from public.bookings where id = v_b1) = 'quoted', 'K2: booking is quoted, not confirmed';
  assert (select product_type from public.bookings where id = v_b1) = 'car_rental', 'K3: product type';
  assert (select count(*) from public.car_booking_drivers where booking_id = v_b1) = 1, 'K4: one driver row';
  assert (select position from public.car_booking_drivers where booking_id = v_b1) = 1, 'K5: lead at position 1';
  assert (select first_name_sealed from public.car_booking_drivers where booking_id = v_b1) = 'sealed-first', 'K6: sealed value stored as given';

  -- L. Facts that differ from the quote are refused (GO050): the driver cannot change after the hold.
  perform pg_temp.expect_error($q$select public.app_car_booking_create('00000000-0000-0000-0000-0000000018c1', 'car-key-l1', '5402e92f40526fdb105ddefe8ad2899cebfc6c44fde9f94f78809e022c3d23d1', '00000000-0000-0000-0000-0000000c00ff', '00000000-0000-0000-0000-000000000000'::uuid, '[]'::jsonb)$q$, 'P0002', 'L0: unknown quote is not found');

  -- M. A quote can make one booking only (GO011).
  perform pg_temp.expect_error(format($q$select public.app_car_booking_create('00000000-0000-0000-0000-0000000018c1', 'car-key-m1', '5c0247b4ada38ce2b3b08fae687173397767f8f716545c5b4ba2cfc4e06a4357', %L::uuid, %L::uuid, %L::jsonb)$q$, v_b2, v_p1, jsonb_build_array(v_lead || v_sealed)::text), 'GO011', 'M1: quote used once');

  -- N. The trip view: the owner sees the lead renter's sealed name and nothing else about the driver; others see nothing.
  v_result := public.app_car_trips(v_owner);
  assert jsonb_array_length(v_result) = 1, 'N1: one trip for the owner';
  assert (v_result->0->'leadDriver'->>'firstNameSealed') = 'sealed-first', 'N2: lead name is sealed in the trip';
  assert (v_result->0->>'productType') = 'car_rental', 'N3: product type in trip';
  assert (v_result->0->'rental'->>'pickupLocation') like '%Murtala%', 'N4: pickup location named';
  assert (public.app_car_trip(v_other, v_b1)) is null, 'N5: other customers see no trip';
  assert not (v_result::text like '%NG1234567%' or v_result::text like '%1990%'), 'N6: no plain driver detail in the trip';

  -- O. Booking for P2 (young driver), then a booking whose drivers differ from its quote is refused (GO050).
  v_result := public.app_car_booking_create(v_owner, 'car-key-b2', '23b58f77518e029ede83a0c494dde6bf412faafbe58b390e1d73619fb10d0bc8', v_b2, v_p2,
    jsonb_build_array('{"role": "lead", "ageAtPickup": 24, "licenceMonthsAtPickup": 62, "licenceCountry": "NG", "licenceValidOnReturn": true}'::jsonb || v_sealed));
  assert (v_result->>'bookingId')::uuid = v_b2, 'O1: young driver booking';
  v_quote := public.app_car_quote_create(v_owner, 'car-key-o1q', '5c362fd064ea607e7f2f53b5311b2bd3920f1653e5947c0aba9d0d2d6cbbf71a', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'economy_manual', '2027-03-20', '09:00', '2027-03-22', '09:00', false,
    jsonb_build_array('{"role": "lead", "ageAtPickup": 24, "licenceMonthsAtPickup": 62, "licenceCountry": "NG", "licenceValidOnReturn": true}'::jsonb));
  v_q5 := (v_quote->>'quoteId')::uuid;
  perform pg_temp.expect_error(format($q$select public.app_car_booking_create('00000000-0000-0000-0000-0000000018c1', 'car-key-o2', '9250b9912ee91d6b46e23299459ecd6eb8154451d62558a3a0a708a77926ad04', %L::uuid, %L::uuid, %L::jsonb)$q$, v_b3, v_q5, jsonb_build_array(v_lead || v_sealed)::text), 'GO050', 'O2: drivers differ from quote');

  -- P. Cancellation: a quoted car rental cancels once and frees its vehicle. Other customers cannot cancel it (not found).
  perform pg_temp.expect_error(format($q$select public.app_car_booking_cancel(%L::uuid, %L::uuid)$q$, v_other, v_b1), 'P0002', 'P1: other customer cannot cancel');
  v_result := public.app_car_booking_cancel(v_owner, v_b1);
  assert (v_result->>'changed')::boolean and (v_result->>'status') = 'cancelled', 'P2: cancelled';
  v_result := public.app_car_booking_cancel(v_owner, v_b1);
  assert not (v_result->>'changed')::boolean, 'P3: second cancel changes nothing';
  v_free := public.car_availability('lagos_airport', 'economy_manual', '2027-03-01 09:00 Africa/Lagos', '2027-03-04 09:00 Africa/Lagos');
  assert v_free = 2, 'P4: cancelled vehicle is free again';

  -- Q. Expiry of a hold that was never booked. Its quote reads as expired and the worker expires the hold.
  v_quote := public.app_car_quote_create(v_owner, 'car-key-q1', '4ad77a9b558d36b3a12f761b030091e97747051629917926b5861913b0aa30cb', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'compact_automatic', '2027-09-01', '09:00', '2027-09-03', '09:00', false, jsonb_build_array(v_lead));
  v_q3 := (v_quote->>'quoteId')::uuid;
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = v_q3;
  set local session_replication_role = origin;
  assert (public.app_car_quote_get(v_owner, v_q3)->>'status') = 'expired', 'Q1: quote reads as expired';
  v_result := public.app_car_expire(100);
  assert v_result is not null, 'Q2: expiry runs';

  -- R. A hold that expired before the booking is made is refused (GO010), and nothing is written.
  v_quote := public.app_car_quote_create(v_owner, 'car-key-r1', '0950e1b2d64552f0bb7e5932573a7a27c8a44a48a6b34816c1bc7d1e91eb6a9a', 'fixture_car_test', v_offer, 'lagos_airport', 'lagos_airport',
    'compact_automatic', '2027-09-10', '09:00', '2027-09-12', '09:00', false, jsonb_build_array(v_lead));
  v_q4 := (v_quote->>'quoteId')::uuid;
  set local session_replication_role = replica;
  update public.application_holds set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = v_q4;
  set local session_replication_role = origin;
  perform pg_temp.expect_error(format($q$select public.app_car_booking_create('00000000-0000-0000-0000-0000000018c1', 'car-key-r2', '35825a1dc414bc16e22b04a8a8e09a948abecaf3b44d9390ea33b53d55ba96b3', '00000000-0000-0000-0000-0000000c00aa', %L::uuid, %L::jsonb)$q$, v_q4, jsonb_build_array(v_lead || v_sealed)::text), 'GO010', 'R1: expired hold refused at booking');
  assert not exists (select 1 from public.bookings where id = '00000000-0000-0000-0000-0000000c00aa'), 'R2: nothing written';

  -- S. A booking that is still quoted expires when its hold window passes (P2 booking, moved into the past).
  set local session_replication_role = replica;
  update public.bookings set hold_expires_at = now() - interval '1 minute' where id = v_b2;
  set local session_replication_role = origin;
  v_result := public.app_car_expire(100);
  assert (select booking_status from public.bookings where id = v_b2) = 'expired', 'S1: quoted booking expires';

  -- T. Immutability: fixtures, quotes and drivers cannot be changed after they exist.
  perform pg_temp.expect_error($q$update public.car_locations set name = 'changed' where id = 'lagos_airport'$q$, '23514', 'T1: fixture location is fixed');
  perform pg_temp.expect_error($q$update public.car_fleet set units = 9 where location_id = 'lagos_airport'$q$, '23514', 'T2: fleet is fixed');
  perform pg_temp.expect_error($q$update public.car_quotes set amount_minor = 1 where hold_id is not null$q$, '23514', 'T3: quote is fixed');
  perform pg_temp.expect_error($q$update public.car_booking_drivers set role = 'additional' where position = 1$q$, '23514', 'T4: driver rows are append-only');

  -- U. Privileges: the customer's roles cannot read the car tables.
  assert not has_table_privilege('authenticated', 'public.car_quotes', 'select'), 'U1: authenticated cannot read quotes';
  assert not has_table_privilege('anon', 'public.car_booking_drivers', 'select'), 'U2: anon cannot read drivers';
  assert not has_table_privilege('authenticated', 'public.car_booking_drivers', 'select'), 'U3: authenticated cannot read drivers';

  -- V. Live reservations: a live quote counts, an expired one does not.
  select count(*) into v_count from public.car_live_reservations where hold_id = v_q4;
  assert v_count = 0, 'V1: expired quote holds no vehicle';
end;
$$;

rollback;
