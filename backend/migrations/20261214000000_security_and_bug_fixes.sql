-- ============================================================================
-- SECURITY, RLS, SCHEMA & RPC BUG FIXES (2026-12-14)
-- ============================================================================

-- 1. Prevent non-admins from escalating privileges or altering protected profile columns
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow service_role / SQL migrations (auth.uid() IS NULL) and super admins
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin THEN
    RAISE EXCEPTION 'Cannot modify is_super_admin';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Cannot modify deleted_at directly';
  END IF;

  IF NEW.rating IS DISTINCT FROM OLD.rating THEN
    RAISE EXCEPTION 'Cannot modify rating directly';
  END IF;

  IF NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
     OR NEW.stripe_connect_id IS DISTINCT FROM OLD.stripe_connect_id THEN
    RAISE EXCEPTION 'Cannot modify Stripe identifiers directly';
  END IF;

  -- Allow setting initial role once during onboarding (NULL -> client/chauffeur),
  -- but block changing an already-assigned role.
  IF OLD.role IS NOT NULL AND NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Cannot change assigned role';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_privilege_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_privilege_escalation();


-- 2. Harden handle_new_user() and populate name, phone_number, and valid role from metadata
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_raw_role text := lower(coalesce(new.raw_user_meta_data->>'role', ''));
  v_role public.user_role;
BEGIN
  IF v_raw_role = 'chauffeur' THEN
    v_role := 'chauffeur'::public.user_role;
  ELSIF v_raw_role IN ('client', 'passenger') THEN
    v_role := 'client'::public.user_role;
  ELSE
    v_role := NULL;
  END IF;

  INSERT INTO public.profiles (id, email, first_name, last_name, phone_number, role)
  VALUES (
    new.id,
    coalesce(new.email, ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'first_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'last_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'phone_number', new.raw_user_meta_data->>'phone', '')), ''),
    v_role
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$$;


-- 3. Harden is_admin() search_path
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND is_super_admin = true
      AND deleted_at IS NULL
  );
END;
$$;


-- 4. Lock down promote_to_admin and update_surge_zone
CREATE OR REPLACE FUNCTION public.promote_to_admin(target_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_user_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin privileges required';
  END IF;

  SELECT id INTO admin_user_id
  FROM auth.users
  WHERE email = target_email
  LIMIT 1;

  IF admin_user_id IS NOT NULL THEN
    UPDATE public.profiles SET is_super_admin = true WHERE id = admin_user_id;
  ELSE
    RAISE EXCEPTION 'No user found with email: %', target_email;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.promote_to_admin(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_to_admin(text) TO service_role;

CREATE OR REPLACE FUNCTION public.update_surge_zone(
  zone_id text,
  new_multiplier numeric(3,2),
  driver_count integer,
  request_count integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin privileges required';
  END IF;

  INSERT INTO public.surge_zones (zone_identifier, current_multiplier, active_drivers, pending_requests, updated_at)
  VALUES (zone_id, new_multiplier, driver_count, request_count, now())
  ON CONFLICT (zone_identifier) DO UPDATE
  SET current_multiplier = excluded.current_multiplier,
      active_drivers = excluded.active_drivers,
      pending_requests = excluded.pending_requests,
      updated_at = now();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_surge_zone(text, numeric, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_surge_zone(text, numeric, integer, integer) TO service_role;


-- 5. Harden accept_ride: verify approved chauffeur and target_driver_id
CREATE OR REPLACE FUNCTION public.accept_ride(
  ride_uuid uuid,
  driver_uuid uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  req record;
  v_is_approved_chauffeur boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    INNER JOIN public.driver_details dd ON dd.profile_id = p.id
    WHERE p.id = v_uid
      AND p.role = 'chauffeur'
      AND p.deleted_at IS NULL
      AND dd.status = 'approved'
  ) INTO v_is_approved_chauffeur;

  IF NOT v_is_approved_chauffeur THEN
    RETURN false;
  END IF;

  SELECT * INTO req
  FROM public.ride_requests
  WHERE id = ride_uuid
    AND status = 'pending'
    AND (target_driver_id IS NULL OR target_driver_id = v_uid)
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.rides (
    id, passenger_id, driver_id,
    pickup_location, pickup_address,
    dropoff_location, dropoff_address,
    fare_amount, type, scheduled_time, passenger_note,
    status, driver_lat, driver_lng
  ) VALUES (
    ride_uuid,
    req.passenger_id,
    v_uid,
    req.pickup_location,
    req.pickup_address,
    req.dropoff_location,
    req.dropoff_address,
    req.fare_amount,
    req.type,
    req.scheduled_time,
    req.passenger_note,
    'accepted'::public.ride_status,
    NULL, NULL
  );

  UPDATE public.ride_requests
  SET status = 'accepted'
  WHERE id = ride_uuid;

  RETURN true;
END;
$$;


-- 6. Fix ride_requests RLS (drop using(true) update and auth.role() = 'authenticated' select)
DROP POLICY IF EXISTS "Ride requests are viewable by all" ON public.ride_requests;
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
      AND EXISTS (
        SELECT 1 FROM public.driver_details dd
        WHERE dd.profile_id = auth.uid() AND dd.status = 'approved'
      )
    )
  );

DROP POLICY IF EXISTS "Anyone can update ride requests" ON public.ride_requests;
DROP POLICY IF EXISTS "Ride requests can be updated by participants" ON public.ride_requests;
CREATE POLICY "Ride requests can be updated by participants"
  ON public.ride_requests FOR UPDATE
  TO authenticated
  USING (
    passenger_id = auth.uid()
    OR target_driver_id = auth.uid()
    OR public.is_admin()
  )
  WITH CHECK (
    passenger_id = auth.uid()
    OR target_driver_id = auth.uid()
    OR public.is_admin()
  );


-- 7. Fix rides RLS (remove anon read on requested rides & remove broad client update policy)
DROP POLICY IF EXISTS "Rides are viewable by participants" ON public.rides;
CREATE POLICY "Rides are viewable by participants"
  ON public.rides FOR SELECT
  TO authenticated
  USING (
    auth.uid() = passenger_id
    OR auth.uid() = driver_id
    OR public.is_admin()
    OR (
      status = 'requested'::public.ride_status
      AND EXISTS (
        SELECT 1 FROM public.driver_details dd
        WHERE dd.profile_id = auth.uid() AND dd.status = 'approved'
      )
    )
  );

-- Route client cancellations through cancel_ride() RPC instead of direct table UPDATE
DROP POLICY IF EXISTS "Clients can cancel their own rides" ON public.rides;


-- 8. Fix sequential chauffeur dispatch (phone_number, remove missing total_rides, filter is_online, match category)
CREATE OR REPLACE FUNCTION public.find_eligible_chauffeurs_for_vehicle(
  p_vehicle_type text,
  p_pickup_lat double precision DEFAULT NULL,
  p_pickup_lng double precision DEFAULT NULL,
  p_radius_meters double precision DEFAULT 50000
)
RETURNS TABLE (
  driver_id uuid,
  first_name text,
  last_name text,
  avatar_url text,
  phone text,
  rating numeric(3,2),
  trips_count integer,
  vehicle_name text,
  license_plate text,
  vehicle_color text,
  distance_meters double precision
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id AS driver_id,
    p.first_name,
    p.last_name,
    p.avatar_url,
    p.phone_number AS phone,
    COALESCE(dd.rating, 5.00)::numeric(3,2) AS rating,
    (
      SELECT count(*)::integer
      FROM public.rides r
      WHERE r.driver_id = p.id AND r.status = 'completed'
    ) AS trips_count,
    TRIM(CONCAT(v.year::text, ' ', v.make, ' ', v.model)) AS vehicle_name,
    v.license_plate,
    v.color AS vehicle_color,
    CASE
      WHEN p_pickup_lat IS NOT NULL AND p_pickup_lng IS NOT NULL AND dd.last_location IS NOT NULL THEN
        ST_Distance(
          dd.last_location::geography,
          ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography
        )
      ELSE 0.0
    END AS distance_meters
  FROM public.profiles p
  INNER JOIN public.driver_details dd ON dd.profile_id = p.id
  INNER JOIN public.vehicles v ON v.driver_id = p.id AND v.is_active = true
  WHERE p.role = 'chauffeur'
    AND p.deleted_at IS NULL
    AND dd.status = 'approved'
    AND dd.is_online = true
    AND (
      p_vehicle_type IS NULL
      OR p_vehicle_type = ''
      OR v.category ILIKE '%' || p_vehicle_type || '%'
      OR v.model ILIKE '%' || p_vehicle_type || '%'
      OR v.make ILIKE '%' || p_vehicle_type || '%'
      OR (v.fleet_car_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.fleet_cars fc
          WHERE fc.id = v.fleet_car_id
            AND (
              fc.category ILIKE '%' || p_vehicle_type || '%'
              OR fc.model ILIKE '%' || p_vehicle_type || '%'
              OR fc.make ILIKE '%' || p_vehicle_type || '%'
            )
        ))
    )
    AND (
      p_pickup_lat IS NULL
      OR p_pickup_lng IS NULL
      OR dd.last_location IS NULL
      OR ST_DWithin(
        dd.last_location::geography,
        ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography,
        p_radius_meters
      )
    )
  ORDER BY
    distance_meters ASC,
    rating DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.find_eligible_chauffeurs_for_vehicle(text, double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_eligible_chauffeurs_for_vehicle(text, double precision, double precision, double precision) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.dispatch_next_chauffeur(
  p_ride_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req record;
  v_next_driver record;
  v_declined uuid[];
  v_uid uuid := auth.uid();
BEGIN
  SELECT * INTO v_req
  FROM public.ride_requests
  WHERE id = p_ride_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ride request not found or not pending');
  END IF;

  IF v_uid IS NOT NULL
     AND v_uid <> v_req.passenger_id
     AND (v_req.target_driver_id IS NULL OR v_uid <> v_req.target_driver_id)
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized to dispatch this ride request';
  END IF;

  IF v_req.expires_at IS NOT NULL AND now() >= v_req.expires_at THEN
    UPDATE public.ride_requests
    SET status = 'cancelled'
    WHERE id = p_ride_request_id;

    RETURN jsonb_build_object(
      'success', false,
      'status', 'cancelled',
      'message', 'Ride cancelled: No chauffeur accepted within 30 minutes.'
    );
  END IF;

  v_declined := COALESCE(v_req.declined_driver_ids, '{}'::uuid[]);
  IF v_req.target_driver_id IS NOT NULL AND NOT (v_req.target_driver_id = ANY(v_declined)) THEN
    v_declined := array_append(v_declined, v_req.target_driver_id);
  END IF;

  SELECT driver_id, first_name, last_name, vehicle_name, license_plate
  INTO v_next_driver
  FROM public.find_eligible_chauffeurs_for_vehicle(
    v_req.vehicle_type,
    ST_Y(v_req.pickup_location::geometry),
    ST_X(v_req.pickup_location::geometry),
    50000
  )
  WHERE NOT (driver_id = ANY(v_declined))
  LIMIT 1;

  IF NOT FOUND THEN
    UPDATE public.ride_requests
    SET status = 'cancelled', declined_driver_ids = v_declined
    WHERE id = p_ride_request_id;

    RETURN jsonb_build_object('success', false, 'status', 'cancelled', 'message', 'No chauffeurs available.');
  END IF;

  UPDATE public.ride_requests
  SET
    target_driver_id = v_next_driver.driver_id,
    dispatched_at = timezone('utc'::text, now()),
    dispatch_expires_at = timezone('utc'::text, now()) + interval '2 minutes',
    declined_driver_ids = v_declined
  WHERE id = p_ride_request_id;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_next_driver.driver_id,
    'ride_request',
    'New Executive Booking Request',
    'A new reservation matching your vehicle is waiting for your acceptance (2 min window).',
    jsonb_build_object(
      'ride_request_id', p_ride_request_id,
      'pickup_address', v_req.pickup_address,
      'dropoff_address', v_req.dropoff_address,
      'fare_amount', v_req.fare_amount,
      'expires_at', timezone('utc'::text, now()) + interval '2 minutes'
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'status', 'dispatched',
    'target_driver_id', v_next_driver.driver_id,
    'target_driver_name', v_next_driver.first_name || ' ' || v_next_driver.last_name,
    'vehicle_name', v_next_driver.vehicle_name,
    'dispatch_expires_at', timezone('utc'::text, now()) + interval '2 minutes'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.dispatch_next_chauffeur(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_next_chauffeur(uuid) TO authenticated, service_role;


-- 9. Fix auto_cancel_stale_rides (valid enum 'requested', column scheduled_time, respect future scheduled rides)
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
      passenger_note = CASE
        WHEN passenger_note IS NOT NULL AND passenger_note NOT ILIKE '%Auto-cancelled%' THEN
          passenger_note || ' | Auto-cancelled: No chauffeur matched within 30 minutes'
        ELSE COALESCE(passenger_note, 'Auto-cancelled: No chauffeur matched within 30 minutes')
      END
    WHERE status IN ('pending', 'requested', 'searching')
      AND (
        (expires_at IS NOT NULL AND expires_at < timezone('utc'::text, now()))
        OR (
          COALESCE(scheduled_time, created_at) < timezone('utc'::text, now()) - interval '30 minutes'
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
      AND COALESCE(scheduled_time, created_at) < timezone('utc'::text, now()) - interval '30 minutes'
    RETURNING id
  )
  SELECT count(*) INTO v_count_rides FROM cancelled_r;

  RETURN v_count_requests + v_count_rides;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auto_cancel_stale_rides() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_cancel_stale_rides() TO service_role;

CREATE OR REPLACE FUNCTION public.clean_stale_matching_rides()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  v_count := public.auto_cancel_stale_rides();
  RETURN jsonb_build_object(
    'success', true,
    'cancelled_stale_rides', v_count
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.clean_stale_matching_rides() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clean_stale_matching_rides() TO service_role;


-- 10. Fix cancel_ride (uuid cancelled_by, status guard, search_path)
CREATE OR REPLACE FUNCTION public.cancel_ride(
  p_ride_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_passenger_id uuid;
  v_driver_id uuid;
  v_ride_status public.ride_status;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT passenger_id INTO v_passenger_id
  FROM public.ride_requests
  WHERE id = p_ride_id;

  SELECT COALESCE(v_passenger_id, passenger_id), driver_id, status
  INTO v_passenger_id, v_driver_id, v_ride_status
  FROM public.rides
  WHERE id = p_ride_id;

  IF v_passenger_id IS NULL THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;

  IF v_uid <> v_passenger_id AND (v_driver_id IS NULL OR v_uid <> v_driver_id) AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized to cancel this ride';
  END IF;

  IF v_ride_status IN ('completed'::public.ride_status, 'cancelled'::public.ride_status) THEN
    RAISE EXCEPTION 'Cannot cancel a ride that is already %', v_ride_status;
  END IF;

  UPDATE public.ride_requests
  SET status = 'cancelled',
      passenger_note = CASE
        WHEN p_reason IS NOT NULL AND p_reason <> '' THEN
          COALESCE(passenger_note || ' | ', '') || 'Cancelled: ' || p_reason
        ELSE passenger_note
      END
  WHERE id = p_ride_id
    AND status IN ('pending', 'requested', 'searching', 'accepted');

  UPDATE public.rides
  SET status = 'cancelled'::public.ride_status,
      cancelled_by = v_uid,
      cancelled_reason = p_reason,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_ride_id
    AND status NOT IN ('completed'::public.ride_status, 'cancelled'::public.ride_status);

  RETURN true;
END;
$$;


-- 11. Fix delete_my_account (valid profile_status 'suspended', valid cancelled_reason, search_path)
CREATE OR REPLACE FUNCTION public.delete_my_account(p_reason text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile record;
  v_full_name text;
  v_passenger_rides integer := 0;
  v_driver_rides integer := 0;
  v_total_spend numeric := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  v_full_name := trim(coalesce(v_profile.first_name, '') || ' ' || coalesce(v_profile.last_name, ''));
  SELECT count(*) INTO v_passenger_rides FROM public.rides WHERE passenger_id = v_user_id;
  SELECT count(*) INTO v_driver_rides FROM public.rides WHERE driver_id = v_user_id;
  SELECT coalesce(sum(fare_amount), 0) INTO v_total_spend FROM public.rides WHERE passenger_id = v_user_id AND status = 'completed';

  INSERT INTO public.deleted_accounts_archive (
    original_user_id, email, phone_number, full_name, role, profile_snapshot,
    total_rides_as_passenger, total_rides_as_driver, total_spend_usd,
    deletion_reason, deleted_at, deleted_by
  ) VALUES (
    v_user_id, v_profile.email, v_profile.phone_number, v_full_name, v_profile.role,
    row_to_json(v_profile)::jsonb, v_passenger_rides, v_driver_rides, v_total_spend,
    coalesce(p_reason, 'User requested deletion via app'),
    timezone('utc'::text, now()), 'user_self'
  );

  UPDATE public.profiles
  SET
    deleted_at = timezone('utc'::text, now()),
    email = 'deleted_' || v_user_id::text || '@kenick-deleted.internal',
    phone_number = NULL,
    first_name = 'Deleted',
    last_name = 'Account',
    avatar_url = NULL,
    selfie_url = NULL,
    updated_at = timezone('utc'::text, now())
  WHERE id = v_user_id;

  UPDATE public.driver_details
  SET
    is_online = false,
    status = 'suspended'::public.profile_status,
    updated_at = timezone('utc'::text, now())
  WHERE profile_id = v_user_id;

  UPDATE public.rides
  SET
    status = 'cancelled'::public.ride_status,
    cancelled_by = v_user_id,
    cancelled_reason = 'Account deleted by client',
    updated_at = timezone('utc'::text, now())
  WHERE passenger_id = v_user_id
    AND status IN ('requested', 'accepted', 'arriving');

  UPDATE public.rides
  SET
    status = 'requested'::public.ride_status,
    driver_id = NULL,
    updated_at = timezone('utc'::text, now())
  WHERE driver_id = v_user_id
    AND status IN ('accepted', 'arriving');

  DELETE FROM public.user_devices WHERE user_id = v_user_id;
  DELETE FROM public.device_biometrics WHERE user_id = v_user_id;

  UPDATE auth.users
  SET
    banned_until = '3000-01-01 00:00:00+00'::timestamptz,
    updated_at = timezone('utc'::text, now())
  WHERE id = v_user_id;

  DELETE FROM auth.refresh_tokens WHERE user_id = v_user_id::text;

  RETURN json_build_object('success', true, 'message', 'Account permanently deleted and archived.');
END;
$$;


-- 12. Fix client_reviews RLS (enforce status='pending' on public insert, allow is_admin() moderation)
DROP POLICY IF EXISTS "client_reviews_public_insert" ON public.client_reviews;
CREATE POLICY "client_reviews_public_insert"
  ON public.client_reviews
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (status = 'pending');

DROP POLICY IF EXISTS "client_reviews_super_admin_all" ON public.client_reviews;
CREATE POLICY "client_reviews_super_admin_all"
  ON public.client_reviews
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());


-- 13. Tighten notifications, driver_details, and vehicles RLS
DROP POLICY IF EXISTS "System can insert notifications" ON public.notifications;
CREATE POLICY "Users or admins can insert notifications"
  ON public.notifications FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Driver details are viewable by everyone" ON public.driver_details;
CREATE POLICY "Driver details are viewable by authenticated users"
  ON public.driver_details FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Vehicles are viewable by everyone" ON public.vehicles;
CREATE POLICY "Vehicles are viewable by authenticated users"
  ON public.vehicles FOR SELECT
  TO authenticated
  USING (true);


-- 14. Harden biometric RPCs (auth.uid() check + search_path)
CREATE OR REPLACE FUNCTION public.register_device_biometric(
  p_user_id uuid,
  p_device_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR (auth.uid() <> p_user_id AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  INSERT INTO public.device_biometrics (user_id, device_id, is_enabled, last_verified_at)
  VALUES (p_user_id, p_device_id, true, timezone('utc'::text, now()))
  ON CONFLICT (user_id, device_id)
  DO UPDATE SET
    is_enabled = true,
    last_verified_at = timezone('utc'::text, now()),
    updated_at = timezone('utc'::text, now());
END;
$$;

CREATE OR REPLACE FUNCTION public.unregister_device_biometric(
  p_user_id uuid,
  p_device_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR (auth.uid() <> p_user_id AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  UPDATE public.device_biometrics
  SET is_enabled = false, updated_at = timezone('utc'::text, now())
  WHERE user_id = p_user_id AND device_id = p_device_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_device_biometric(
  p_user_id uuid,
  p_device_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR (auth.uid() <> p_user_id AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  UPDATE public.device_biometrics
  SET last_verified_at = timezone('utc'::text, now()),
      updated_at = timezone('utc'::text, now())
  WHERE user_id = p_user_id
    AND device_id = p_device_id
    AND is_enabled = true;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_device_biometric(
  p_email text,
  p_device_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id uuid;
  v_last_verified_at timestamptz;
  v_days_diff integer;
BEGIN
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE email = p_email;

  IF v_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT last_verified_at INTO v_last_verified_at
  FROM public.device_biometrics
  WHERE user_id = v_user_id
    AND device_id = p_device_id
    AND is_enabled = true;

  IF v_last_verified_at IS NULL THEN
    RETURN NULL;
  END IF;

  v_days_diff := extract(day FROM (timezone('utc'::text, now()) - v_last_verified_at));

  IF v_days_diff >= 7 THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'user_id', v_user_id,
    'days_remaining', 7 - v_days_diff
  );
END;
$$;
