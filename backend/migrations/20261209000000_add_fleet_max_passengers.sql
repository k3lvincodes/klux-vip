-- =========================================================================
-- Migration: Add max_passengers capacity to public.fleet_cars
-- Allows admins to specify exact passenger capacity per vehicle model
-- =========================================================================

alter table public.fleet_cars
  add column if not exists max_passengers integer;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'valid_fleet_max_passengers'
  ) then
    alter table public.fleet_cars
      add constraint valid_fleet_max_passengers
      check (max_passengers is null or (max_passengers >= 1 and max_passengers <= 100));
  end if;
end $$;
