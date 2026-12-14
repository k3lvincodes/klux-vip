-- ============================================================================
-- PER-CATEGORY FARE RATES (Sedans, SUVs, Vans; Buses handled separately later)
-- ============================================================================

ALTER TABLE public.fare_rates
  ADD COLUMN IF NOT EXISTS vehicle_category text NOT NULL DEFAULT 'Default';

ALTER TABLE public.fare_rates
  DROP CONSTRAINT IF EXISTS fare_rates_country_code_state_or_region_key;

DROP INDEX IF EXISTS idx_fare_rates_country_state_category;
CREATE UNIQUE INDEX idx_fare_rates_country_state_category
  ON public.fare_rates (country_code, COALESCE(state_or_region, ''), vehicle_category);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'valid_fare_rate_category'
  ) THEN
    ALTER TABLE public.fare_rates
      ADD CONSTRAINT valid_fare_rate_category
      CHECK (vehicle_category IN ('Default', 'Sedans', 'SUVs', 'Vans'));
  END IF;
END $$;
