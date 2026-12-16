-- Migration: Fix audit bugs (FK, RPCs, RLS policies, triggers, Bus cron exemption, contact_submissions)

-- 1. Allow transactions.ride_id to store ride_requests.id prior to ride acceptance
--    (accept_ride and accept_bus_quote insert rides with id = ride_requests.id).
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_ride_id_fkey;

CREATE INDEX IF NOT EXISTS idx_transactions_ride_id
  ON public.transactions(ride_id);

-- 2. Fix delete_my_account(p_reason text DEFAULT NULL) to archive into public.deleted_accounts
CREATE OR REPLACE FUNCTION public.delete_my_account(p_reason text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile record;
  v_passenger_rides int := 0;
  v_driver_rides int := 0;
  v_total_spend numeric := 0;
  v_full_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  SELECT COUNT(*) INTO v_passenger_rides FROM public.rides WHERE passenger_id = v_user_id;
  SELECT COUNT(*) INTO v_driver_rides FROM public.rides WHERE driver_id = v_user_id;
  SELECT COALESCE(SUM(fare_amount), 0) INTO v_total_spend
  FROM public.rides
  WHERE passenger_id = v_user_id AND status = 'completed';

  v_full_name := NULLIF(TRIM(COALESCE(v_profile.first_name, '') || ' ' || COALESCE(v_profile.last_name, '')), '');

  INSERT INTO public.deleted_accounts (
    user_id,
    original_email,
    original_phone,
    full_name,
    role,
    lifetime_rides_as_passenger,
    lifetime_rides_as_driver,
    lifetime_spend_or_earned,
    archived_at
  ) VALUES (
    v_user_id,
    v_profile.email,
    v_profile.phone_number,
    v_full_name,
    v_profile.role::text,
    v_passenger_rides,
    v_driver_rides,
    v_total_spend,
    timezone('utc'::text, now())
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
    cancelled_reason = COALESCE(p_reason, 'Account deleted by client'),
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

  RETURN json_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_my_account(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_my_account(text) TO authenticated;

-- 3. Fix cancel_ride(uuid, text) so pending ride_requests are not overwritten with NULL from rides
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
  v_req_passenger_id uuid;
  v_req_driver_id uuid;
  v_req_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT passenger_id, target_driver_id, status
  INTO v_req_passenger_id, v_req_driver_id, v_req_status
  FROM public.ride_requests
  WHERE id = p_ride_id;

  SELECT passenger_id, driver_id, status
  INTO v_passenger_id, v_driver_id, v_ride_status
  FROM public.rides
  WHERE id = p_ride_id;

  v_passenger_id := COALESCE(v_passenger_id, v_req_passenger_id);
  v_driver_id := COALESCE(v_driver_id, v_req_driver_id);

  IF v_passenger_id IS NULL AND v_req_status IS NULL THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;

  IF v_uid <> v_passenger_id
     AND (v_driver_id IS NULL OR v_uid <> v_driver_id)
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized to cancel this ride';
  END IF;

  IF v_ride_status IN ('completed'::public.ride_status, 'cancelled'::public.ride_status) THEN
    RAISE EXCEPTION 'Cannot cancel a ride that is already %', v_ride_status;
  END IF;

  UPDATE public.ride_requests
  SET status = 'cancelled',
      quote_status = CASE WHEN quote_status IN ('awaiting_quotes', 'quoted') THEN 'cancelled' ELSE quote_status END,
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

REVOKE ALL ON FUNCTION public.cancel_ride(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_ride(uuid, text) TO authenticated;

-- 4. Drop legacy permissive RLS policies whose names differed from 20261214000000_security_and_bug_fixes.sql
DROP POLICY IF EXISTS "Drivers can update ride requests" ON public.ride_requests;
DROP POLICY IF EXISTS "Chauffeurs can see requested rides." ON public.rides;
DROP POLICY IF EXISTS "Chauffeurs can accept requested rides." ON public.rides;
DROP POLICY IF EXISTS "Service can insert notifications." ON public.notifications;
DROP POLICY IF EXISTS "Chauffeur details are viewable by everyone." ON public.driver_details;
DROP POLICY IF EXISTS "Vehicles are viewable by everyone." ON public.vehicles;

-- Allow assigned chauffeurs to update active rides (status transitions & live GPS)
DROP POLICY IF EXISTS "Assigned chauffeurs can update active rides" ON public.rides;
CREATE POLICY "Assigned chauffeurs can update active rides"
  ON public.rides
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = driver_id
    AND status IN ('accepted', 'arriving', 'in_progress')
  )
  WITH CHECK (
    auth.uid() = driver_id
    AND status IN ('accepted', 'arriving', 'in_progress', 'completed', 'cancelled')
  );

-- Prevent non-admin users from self-approving driver_details or driver_documents
CREATE OR REPLACE FUNCTION public.prevent_driver_self_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF TG_TABLE_NAME = 'driver_details' THEN
      NEW.status := OLD.status;
      NEW.verification_status := OLD.verification_status;
    ELSIF TG_TABLE_NAME = 'driver_documents' THEN
      NEW.status := OLD.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_driver_details_self_approval ON public.driver_details;
CREATE TRIGGER trg_prevent_driver_details_self_approval
  BEFORE UPDATE ON public.driver_details
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_driver_self_approval();

DROP TRIGGER IF EXISTS trg_prevent_driver_documents_self_approval ON public.driver_documents;
CREATE TRIGGER trg_prevent_driver_documents_self_approval
  BEFORE UPDATE ON public.driver_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_driver_self_approval();

-- Guard profiles.is_affiliate in prevent_profile_privilege_escalation()
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin
       OR NEW.is_affiliate IS DISTINCT FROM OLD.is_affiliate THEN
      RAISE EXCEPTION 'Unauthorized privilege escalation attempt';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 5. Align cancel_expired_rides() with auto_cancel_stale_rides() so Bus quotes are exempt for 5 days
CREATE OR REPLACE FUNCTION public.cancel_expired_rides()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.auto_cancel_stale_rides();
END;
$$;

-- 6. Create contact_submissions table for landing page contact form
CREATE TABLE IF NOT EXISTS public.contact_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  subject text,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.contact_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can submit contact inquiry" ON public.contact_submissions;
CREATE POLICY "Anyone can submit contact inquiry"
  ON public.contact_submissions
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can view contact submissions" ON public.contact_submissions;
CREATE POLICY "Admins can view contact submissions"
  ON public.contact_submissions
  FOR SELECT
  TO authenticated
  USING (public.is_admin());
