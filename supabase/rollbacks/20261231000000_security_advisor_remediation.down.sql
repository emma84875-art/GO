-- Rollback for 20261231000000. Restores the previous function configuration and removes the explicit deny policies.
-- The deny policies grant nothing, so removing them restores the same access as before.
alter function public.airport_publish(uuid) reset search_path;
alter function public.airport_search(text, text[], integer) reset search_path;
alter function public.airport_lookup(text[]) reset search_path;

do $$
declare
  t text;
begin
  foreach t in array array[
    'airport_catalogue_pointer', 'airport_dataset_versions', 'airport_staging', 'airports', 'application_holds',
    'booking_passengers', 'booking_status_history', 'car_booking_drivers', 'car_fleet', 'car_locations',
    'car_model_prices', 'car_models', 'car_quotes', 'car_rental_policies', 'car_rental_providers', 'car_reservations',
    'flight_idempotency', 'flight_quotes', 'hotel_booking_guests', 'hotel_quotes', 'hotel_reservations',
    'hotel_room_inventory', 'idempotency_records', 'payment_webhook_events', 'super_administrators'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_no_signed_in_access', t);
  end loop;
end
$$;
