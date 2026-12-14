-- ============================================================================
-- BUS QUOTES, AFFILIATE-ONLY DISPATCH, 30% PLATFORM FEE, 3-DECLINE / 5-DAY CANCEL
-- ============================================================================

-- 1. Track affiliate status on profiles and sync from auth metadata
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_affiliate boolean NOT NULL DEFAULT false;

UPDATE public.profiles p
SET is_affiliate = true
FROM auth.users u
WHERE u.id = p.id
  AND lower(coalesce(u.raw_user_meta_data->>'role', '')) = 'affiliate';

-- Update handle_new_user so Affiliate signups set role='chauffeur' and is_affiliate=true
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_raw_role text := lower(coalesce(new.raw_user_meta_data->>'role', ''));
  v_role public.user_role;
  v_is_affiliate boolean := false;
BEGIN
  IF v_raw_role = 'affiliate' THEN
    v_role := 'chauffeur'::public.user_role;
    v_is_affiliate := true;
  ELSIF v_raw_role = 'chauffeur' THEN
    v_role := 'chauffeur'::public.user_role;
  ELSIF v_raw_role IN ('client', 'passenger') THEN
    v_role := 'client'::public.user_role;
  ELSE
    v_role := NULL;
  END IF;

  INSERT INTO public.profiles (id, email, first_name, last_name, phone_number, role, is_affiliate)
  VALUES (
    new.id,
    coalesce(new.email, ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'first_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'last_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'phone_number', new.raw_user_meta_data->>'phone', '')), ''),
    v_role,
    v_is_affiliate
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$$;

-- 2. Extend ride_requests and rides for Bus quote lifecycle and 30% platform fee
ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS vehicle_category text,
  ADD COLUMN IF NOT EXISTS quote_status text NOT NULL DEFAULT 'none'
    CHECK (quote_status IN ('none', 'awaiting_quote', 'quoted', 'accepted', 'cancelled')),
  ADD COLUMN IF NOT EXISTS declined_quotes_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_activity_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now());

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS is_bus_quote boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS platform_fee_rate numeric(5,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_fee_amount numeric(10,2) NOT NULL DEFAULT 0;

-- 3. Create bus_quotes table
CREATE TABLE IF NOT EXISTS public.bus_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_request_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  affiliate_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quoted_amount numeric(10,2) NOT NULL CHECK (quoted_amount > 0),
  notes text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  responded_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_bus_quotes_request ON public.bus_quotes (ride_request_id, status);
CREATE INDEX IF NOT EXISTS idx_bus_quotes_affiliate ON public.bus_quotes (affiliate_id, status);

ALTER TABLE public.bus_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bus_quotes_select" ON public.bus_quotes;
CREATE POLICY "bus_quotes_select"
  ON public.bus_quotes FOR SELECT
  TO authenticated
  USING (
    affiliate_id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.ride_requests rr
      WHERE rr.id = bus_quotes.ride_request_id
        AND rr.passenger_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "bus_quotes_insert_affiliate" ON public.bus_quotes;
CREATE POLICY "bus_quotes_insert_affiliate"
  ON public.bus_quotes FOR INSERT
  TO authenticated
  WITH CHECK (
    affiliate_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      INNER JOIN public.driver_details dd ON dd.profile_id = p.id
      WHERE p.id = auth.uid()
        AND p.is_affiliate = true
        AND dd.status = 'approved'
    )
  );

-- 4. Update ride_requests SELECT RLS: only Affiliates (not regular chauffeurs) see Buses requests
DROP POLICY IF EXISTS "Ride requests are viewable by target driver or creator" ON public.ride_requests;
CREATE POLICY "Ride requests are viewable by target driver or creator"
  ON public.ride_requests FOR SELECT
  TO authenticated
  USING (
    passenger_id = auth.uid()
    OR target_driver_id = auth.uid()
    OR public.is_admin()
    OR (
      target_driver_id IS NULL
      AND status = 'pending'
      AND (
        (
          coalesce(vehicle_category, '') = 'Buses'
          AND EXISTS (
            SELECT 1 FROM public.profiles p
            INNER JOIN public.driver_details dd ON dd.profile_id = p.id
            WHERE p.id = auth.uid()
              AND p.is_affiliate = true
              AND dd.status = 'approved'
          )
        )
        OR (
          coalesce(vehicle_category, '') <> 'Buses'
          AND EXISTS (
            SELECT 1 FROM public.driver_details dd
            WHERE dd.profile_id = auth.uid() AND dd.status = 'approved'
          )
        )
      )
    )
  );

-- 5. Affiliate submits a Bus quote
CREATE OR REPLACE FUNCTION public.submit_bus_quote(
  p_ride_request_id uuid,
  p_amount numeric,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_quote_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Quote amount must be greater than zero';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    INNER JOIN public.driver_details dd ON dd.profile_id = p.id
    WHERE p.id = v_uid
      AND p.is_affiliate = true
      AND p.deleted_at IS NULL
      AND dd.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'Only approved affiliates can quote Bus reservations';
  END IF;

  SELECT * INTO v_req
  FROM public.ride_requests
  WHERE id = p_ride_request_id
    AND status = 'pending'
    AND coalesce(vehicle_category, '') = 'Buses'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus reservation request not found or no longer open';
  END IF;

  INSERT INTO public.bus_quotes (ride_request_id, affiliate_id, quoted_amount, notes, status)
  VALUES (p_ride_request_id, v_uid, round(p_amount::numeric, 2), nullif(trim(coalesce(p_notes, '')), ''), 'pending')
  RETURNING id INTO v_quote_id;

  UPDATE public.ride_requests
  SET quote_status = 'quoted',
      last_activity_at = timezone('utc'::text, now()),
      expires_at = timezone('utc'::text, now()) + interval '5 days'
  WHERE id = p_ride_request_id;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_req.passenger_id,
    'ride_request',
    'New Bus Reservation Quote',
    format('An affiliate quoted $%s for your Bus reservation. Review to accept or decline.', to_char(round(p_amount::numeric, 2), 'FM999999990.00')),
    jsonb_build_object(
      'ride_request_id', p_ride_request_id,
      'quote_id', v_quote_id,
      'quoted_amount', round(p_amount::numeric, 2)
    )
  );

  RETURN v_quote_id;
END;
$$;

-- 6. Client declines a Bus quote (3 declines => auto-cancel reservation)
CREATE OR REPLACE FUNCTION public.decline_bus_quote(
  p_quote_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_quote record;
  v_req record;
  v_new_declines integer;
  v_cancelled boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_quote
  FROM public.bus_quotes
  WHERE id = p_quote_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found or already processed';
  END IF;

  SELECT * INTO v_req
  FROM public.ride_requests
  WHERE id = v_quote.ride_request_id
  FOR UPDATE;

  IF v_req.passenger_id <> v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  UPDATE public.bus_quotes
  SET status = 'declined',
      responded_at = timezone('utc'::text, now())
  WHERE id = p_quote_id;

  v_new_declines := coalesce(v_req.declined_quotes_count, 0) + 1;
  v_cancelled := v_new_declines >= 3;

  UPDATE public.ride_requests
  SET declined_quotes_count = v_new_declines,
      last_activity_at = timezone('utc'::text, now()),
      status = CASE WHEN v_cancelled THEN 'cancelled' ELSE status END,
      quote_status = CASE
        WHEN v_cancelled THEN 'cancelled'
        WHEN EXISTS (
          SELECT 1 FROM public.bus_quotes bq
          WHERE bq.ride_request_id = v_req.id AND bq.status = 'pending'
        ) THEN 'quoted'
        ELSE 'awaiting_quote'
      END,
      passenger_note = CASE
        WHEN v_cancelled THEN coalesce(passenger_note || ' | ', '') || 'Auto-cancelled after 3 declined Bus quotes'
        ELSE passenger_note
      END
  WHERE id = v_req.id;

  RETURN jsonb_build_object(
    'success', true,
    'declined_quotes_count', v_new_declines,
    'reservation_cancelled', v_cancelled
  );
END;
$$;

-- 7. Client accepts a Bus quote (locks in ride with 30% platform fee)
CREATE OR REPLACE FUNCTION public.accept_bus_quote(
  p_quote_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_quote record;
  v_req record;
  v_fee_amount numeric(10,2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_quote
  FROM public.bus_quotes
  WHERE id = p_quote_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found or already processed';
  END IF;

  SELECT * INTO v_req
  FROM public.ride_requests
  WHERE id = v_quote.ride_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reservation is no longer open';
  END IF;

  IF v_req.passenger_id <> v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_fee_amount := round((v_quote.quoted_amount * 0.30)::numeric, 2);

  UPDATE public.bus_quotes
  SET status = 'accepted',
      responded_at = timezone('utc'::text, now())
  WHERE id = p_quote_id;

  UPDATE public.bus_quotes
  SET status = 'declined',
      responded_at = timezone('utc'::text, now())
  WHERE ride_request_id = v_req.id
    AND id <> p_quote_id
    AND status = 'pending';

  UPDATE public.ride_requests
  SET status = 'accepted',
      quote_status = 'accepted',
      fare_amount = v_quote.quoted_amount,
      target_driver_id = v_quote.affiliate_id,
      last_activity_at = timezone('utc'::text, now())
  WHERE id = v_req.id;

  INSERT INTO public.rides (
    id, passenger_id, driver_id,
    pickup_location, pickup_address,
    dropoff_location, dropoff_address,
    fare_amount, type, scheduled_time, passenger_note,
    status, is_bus_quote, platform_fee_rate, platform_fee_amount
  ) VALUES (
    v_req.id,
    v_req.passenger_id,
    v_quote.affiliate_id,
    v_req.pickup_location,
    v_req.pickup_address,
    v_req.dropoff_location,
    v_req.dropoff_address,
    v_quote.quoted_amount,
    v_req.type,
    v_req.scheduled_time,
    coalesce(v_req.passenger_note || ' | ', '') || format('Accepted Bus Quote: $%s (30%% platform fee)', to_char(v_quote.quoted_amount, 'FM999999990.00')),
    'accepted'::public.ride_status,
    true,
    0.3000,
    v_fee_amount
  )
  ON CONFLICT (id) DO UPDATE
  SET driver_id = excluded.driver_id,
      fare_amount = excluded.fare_amount,
      status = 'accepted'::public.ride_status,
      is_bus_quote = true,
      platform_fee_rate = 0.3000,
      platform_fee_amount = excluded.platform_fee_amount;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_quote.affiliate_id,
    'ride_accepted',
    'Bus Quote Accepted!',
    format('Client accepted your $%s Bus quote. Reservation is now locked in.', to_char(v_quote.quoted_amount, 'FM999999990.00')),
    jsonb_build_object('ride_id', v_req.id, 'quote_id', p_quote_id, 'fare_amount', v_quote.quoted_amount)
  );

  RETURN v_req.id;
END;
$$;

-- 8. Exclude Bus quote requests from 30-min auto-cancel; cancel them after 5 days of inactivity
CREATE OR REPLACE FUNCTION public.auto_cancel_stale_rides()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count_requests integer := 0;
  v_count_rides integer := 0;
BEGIN
  WITH cancelled_reqs AS (
    UPDATE public.ride_requests
    SET
      status = 'cancelled',
      quote_status = CASE WHEN coalesce(vehicle_category, '') = 'Buses' THEN 'cancelled' ELSE quote_status END,
      passenger_note = CASE
        WHEN coalesce(vehicle_category, '') = 'Buses' THEN
          coalesce(passenger_note || ' | ', '') || 'Auto-cancelled: No interaction within 5 days'
        WHEN passenger_note IS NOT NULL AND passenger_note NOT ILIKE '%Auto-cancelled%' THEN
          passenger_note || ' | Auto-cancelled: No chauffeur matched within 30 minutes'
        ELSE COALESCE(passenger_note, 'Auto-cancelled: No chauffeur matched within 30 minutes')
      END
    WHERE status IN ('pending', 'requested', 'searching')
      AND (
        (
          coalesce(vehicle_category, '') = 'Buses'
          AND (
            last_activity_at < timezone('utc'::text, now()) - interval '5 days'
            OR (expires_at IS NOT NULL AND expires_at < timezone('utc'::text, now()))
          )
        )
        OR (
          coalesce(vehicle_category, '') <> 'Buses'
          AND (
            (expires_at IS NOT NULL AND expires_at < timezone('utc'::text, now()))
            OR COALESCE(scheduled_time, created_at) < timezone('utc'::text, now()) - interval '30 minutes'
          )
        )
      )
    RETURNING id
  )
  SELECT count(*) INTO v_count_requests FROM cancelled_reqs;

  WITH cancelled_r AS (
    UPDATE public.rides
    SET
      status = 'cancelled'::public.ride_status,
      cancelled_reason = 'Auto-cancelled: No chauffeur matched within 30 minutes',
      updated_at = timezone('utc'::text, now())
    WHERE status = 'requested'::public.ride_status
      AND driver_id IS NULL
      AND is_bus_quote = false
      AND COALESCE(scheduled_time, created_at) < timezone('utc'::text, now()) - interval '30 minutes'
    RETURNING id
  )
  SELECT count(*) INTO v_count_rides FROM cancelled_r;

  RETURN v_count_requests + v_count_rides;
END;
$$;
