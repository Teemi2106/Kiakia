-- Server-side guardrails for rider-supplied location.
--
-- Client checks reject native Android mock-provider fixes and poor/stale GPS
-- readings. This RPC independently limits write rate and movement between
-- recent fixes, and keeps post-outage candidates out of customer tracking until
-- they pass a bounded follow-up check. Client-supplied GPS is not proof of
-- physical location; a compromised device can still fabricate a plausible path.

ALTER TABLE public.riders
  ADD COLUMN IF NOT EXISTS pending_location geography(point, 4326),
  ADD COLUMN IF NOT EXISTS location_rebase_pending_at timestamptz;

CREATE OR REPLACE FUNCTION public.update_rider_location(p_lat double precision, p_lng double precision)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_previous_location geography;
  v_previous_ping_at timestamptz;
  v_pending_location geography;
  v_rebase_pending_at timestamptz;
  v_candidate geography;
  v_elapsed_seconds double precision;
  v_distance_m double precision;
  v_max_distance_m double precision;
  v_now timestamptz;
BEGIN
  PERFORM public._assert_active_caller(true);

  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 THEN
    RAISE EXCEPTION 'update_rider_location: lat % is out of range [-90, 90]', p_lat
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'update_rider_location: lng % is out of range [-180, 180]', p_lng
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT current_location, last_ping_at, pending_location, location_rebase_pending_at
  INTO v_previous_location, v_previous_ping_at, v_pending_location, v_rebase_pending_at
  FROM public.riders
  WHERE user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'update_rider_location: no rider row for the caller - call register_rider() first'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Stamp after acquiring the row lock so concurrent calls are judged in
  -- their serialized order rather than against a timestamp captured pre-lock.
  v_now := clock_timestamp();
  v_candidate := public.st_setsrid(public.st_point(p_lng, p_lat), 4326)::geography;

  -- Keep a post-outage fix private until a second, fresh and plausibly moving
  -- point confirms the baseline. Pending points never update the customer
  -- marker or dispatch calculations.
  IF v_rebase_pending_at IS NOT NULL THEN
    v_elapsed_seconds := extract(epoch FROM (v_now - v_rebase_pending_at));

    IF v_elapsed_seconds > 120 THEN
      UPDATE public.riders
      SET pending_location = v_candidate,
          location_rebase_pending_at = v_now
      WHERE user_id = auth.uid();
      RETURN;
    END IF;

    IF v_elapsed_seconds < 30 THEN
      RAISE EXCEPTION 'update_rider_location: wait at least 30 seconds before confirming a location after an outage'
        USING ERRCODE = 'lock_not_available';
    END IF;

    IF v_pending_location IS NULL THEN
      RAISE EXCEPTION 'update_rider_location: pending location state is incomplete'
        USING ERRCODE = 'internal_error';
    END IF;

    v_distance_m := public.st_distance(v_pending_location, v_candidate);
    IF v_distance_m < 50 THEN
      RAISE EXCEPTION 'update_rider_location: a confirming location must show at least 50 meters of movement'
        USING ERRCODE = 'lock_not_available';
    END IF;

    v_max_distance_m := 100 + (v_elapsed_seconds * 40);
    IF v_distance_m > v_max_distance_m THEN
      RAISE EXCEPTION 'update_rider_location: confirming movement exceeds the plausible distance since the pending location'
        USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.riders
    SET current_location = v_candidate,
        last_ping_at = v_now,
        pending_location = NULL,
        location_rebase_pending_at = NULL
    WHERE user_id = auth.uid();
  ELSE
    IF v_previous_ping_at IS NOT NULL THEN
      v_elapsed_seconds := extract(epoch FROM (v_now - v_previous_ping_at));

      IF v_elapsed_seconds < 2 THEN
        RAISE EXCEPTION 'update_rider_location: wait at least 2 seconds between location updates'
          USING ERRCODE = 'lock_not_available';
      END IF;

      IF v_elapsed_seconds > 120 THEN
        UPDATE public.riders
        SET pending_location = v_candidate,
            location_rebase_pending_at = v_now
        WHERE user_id = auth.uid();
        RETURN;
      ELSIF v_previous_location IS NOT NULL THEN
        v_distance_m := public.st_distance(v_previous_location, v_candidate);
        -- 40 m/s is intentionally generous for a rider in a vehicle. The fixed
        -- 100 m margin absorbs ordinary GPS drift while still rejecting obvious
        -- jumps between consecutive fixes.
        v_max_distance_m := 100 + (greatest(v_elapsed_seconds, 0) * 40);
        IF v_distance_m > v_max_distance_m THEN
          RAISE EXCEPTION 'update_rider_location: movement exceeds the plausible distance since the previous update'
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;

    -- This also stores a first-ever location when last_ping_at is null.
    UPDATE public.riders
    SET current_location = v_candidate,
        last_ping_at = v_now
    WHERE user_id = auth.uid();
  END IF;

  INSERT INTO public.order_rider_locations (order_id, rider_id, lat, lng, updated_at)
  SELECT o.id, auth.uid(), p_lat, p_lng, v_now
  FROM public.orders o
  WHERE o.rider_id = auth.uid()
    AND o.status IN ('rider_assigned', 'picked_up', 'in_transit', 'arrived')
  ON CONFLICT (order_id) DO UPDATE SET
    rider_id = excluded.rider_id,
    lat = excluded.lat,
    lng = excluded.lng,
    updated_at = excluded.updated_at;

  PERFORM public._dispatch_rider_ping(auth.uid(), p_lat, p_lng);
END;
$function$;

COMMENT ON FUNCTION public.update_rider_location(double precision, double precision) IS
  'Writes the caller''s location and fans it out to their active orders. Validates coordinate ranges, serializes per-rider updates, limits ordinary pings to one per two seconds, and rejects movement over 40 m/s plus 100 m GPS tolerance. After a gap over 120 seconds it keeps a candidate private until a second fix arrives 30-120 seconds later, moves at least 50 m, and remains within the speed bound. Android mock-provider and fix-quality checks also run in the Rider app; device-reported GPS is not cryptographic proof.';

-- Keep the RPC callable by signed-in users only. CREATE OR REPLACE preserves
-- the prior ACL, but state it here so this migration remains safe if the
-- function is recreated in another schema state.
REVOKE ALL ON FUNCTION public.update_rider_location(double precision, double precision)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_rider_location(double precision, double precision)
  TO authenticated;
