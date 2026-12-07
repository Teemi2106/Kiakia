-- Store one set of customer delivery rates and rider pay rates for every
-- delivery area. The service_areas columns remain in place because checkout
-- and dispatch read them; this migration keeps those columns synchronized.

alter table platform_settings
  drop constraint if exists platform_settings_known_key_and_bounds;

alter table platform_settings
  add constraint platform_settings_known_key_and_bounds check (
    (key = 'service_fee_bps' and unit = 'bps' and value_int between 0 and 2000)
    or (key = 'default_vendor_commission_bps' and unit = 'bps' and value_int between 0 and 5000)
    or (key = 'dispatch_radius_m' and unit = 'm' and (value_int = 0 or value_int between 1000 and 50000))
    or (key = 'dispatch_max_riders' and unit = 'count' and value_int between 1 and 50)
    or (key = 'dispatch_widen_after_seconds' and unit = 'seconds' and value_int between 0 and 1800)
    or (key = 'dispatch_location_max_age_seconds' and unit = 'seconds' and value_int between 60 and 300)
    or (key = 'dispatch_notify_vendor_after_seconds' and unit = 'seconds' and value_int between 0 and 1800)
    or (key = 'dispatch_offer_timeout_seconds' and unit = 'seconds' and value_int between 15 and 120)
    or (key = 'dispatch_h3_resolution' and unit = 'count' and value_int between 7 and 9)
    or (key = 'dispatch_h3_initial_ring' and unit = 'count' and value_int between 0 and 10)
    or (key = 'dispatch_h3_max_ring' and unit = 'count' and value_int between 1 and 30)
    or (key = 'dispatch_secure_buffer_seconds' and unit = 'seconds' and value_int between 45 and 900)
    or (key = 'dispatch_default_travel_seconds' and unit = 'seconds' and value_int between 60 and 3600)
    or (key = 'dispatch_default_speed_kmh' and unit = 'kmh' and value_int between 5 and 60)
    or (key = 'dispatch_road_factor_pct' and unit = 'pct' and value_int between 100 and 250)
    or (key = 'dispatch_min_history_samples' and unit = 'count' and value_int between 5 and 1000)
    or (key = 'dispatch_vendor_arrival_radius_m' and unit = 'm' and value_int between 30 and 500)
    or (key = 'cashback_bps' and unit = 'bps' and value_int between 0 and 50)
    or (key = 'delivery_base_fee_kobo' and unit = 'kobo' and value_int between 0 and 10000000)
    or (key = 'delivery_per_km_fee_kobo' and unit = 'kobo' and value_int between 0 and 10000000)
    or (key = 'rider_base_fee_kobo' and unit = 'kobo' and value_int between 0 and 10000000)
    or (key = 'rider_per_km_fee_kobo' and unit = 'kobo' and value_int between 0 and 10000000)
  );

-- Start from the first active area's current rates so the global setting
-- preserves the values admins already see. The fallback matches the local
-- development fee values when no area exists yet.
with source_area as (
  select base_delivery_fee_kobo, per_km_fee_kobo, rider_base_fee_kobo, rider_per_km_fee_kobo
  from service_areas
  order by is_active desc, name, id
  limit 1
), rates as (
  select
    coalesce((select base_delivery_fee_kobo from source_area), 80000) as customer_base,
    coalesce((select per_km_fee_kobo from source_area), 20000) as customer_per_km,
    coalesce((select rider_base_fee_kobo from source_area), 60000) as rider_base,
    coalesce((select rider_per_km_fee_kobo from source_area), 15000) as rider_per_km
)
insert into platform_settings (key, value_int, unit)
select 'delivery_base_fee_kobo', customer_base, 'kobo' from rates
union all
select 'delivery_per_km_fee_kobo', customer_per_km, 'kobo' from rates
union all
select 'rider_base_fee_kobo', rider_base, 'kobo' from rates
union all
select 'rider_per_km_fee_kobo', rider_per_km, 'kobo' from rates
on conflict (key) do nothing;

-- Apply the selected global rates to every existing area in one transaction.
update service_areas
set base_delivery_fee_kobo = (select value_int from platform_settings where key = 'delivery_base_fee_kobo'),
    per_km_fee_kobo = (select value_int from platform_settings where key = 'delivery_per_km_fee_kobo'),
    rider_base_fee_kobo = (select value_int from platform_settings where key = 'rider_base_fee_kobo'),
    rider_per_km_fee_kobo = (select value_int from platform_settings where key = 'rider_per_km_fee_kobo');

comment on table platform_settings is
  'Admin-configurable platform-wide fees and dispatch settings. Delivery fee rates are global and mirrored onto every service area for existing checkout and dispatch readers.';

-- New service areas created through the server's service-role API inherit the
-- global rates. SQL fixtures can still provide explicit local test rates.
create function _service_area_apply_global_delivery_fees()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    return new;
  end if;

  perform 1
  from platform_settings
  where key in ('delivery_base_fee_kobo', 'delivery_per_km_fee_kobo', 'rider_base_fee_kobo', 'rider_per_km_fee_kobo')
  order by key
  for share;

  new.base_delivery_fee_kobo := _platform_setting_int('delivery_base_fee_kobo');
  new.per_km_fee_kobo := _platform_setting_int('delivery_per_km_fee_kobo');
  new.rider_base_fee_kobo := _platform_setting_int('rider_base_fee_kobo');
  new.rider_per_km_fee_kobo := _platform_setting_int('rider_per_km_fee_kobo');
  return new;
end;
$$;

revoke all on function _service_area_apply_global_delivery_fees() from public, anon, authenticated, service_role;

create trigger service_areas_apply_global_delivery_fees
before insert on service_areas
for each row execute function _service_area_apply_global_delivery_fees();

create function admin_set_delivery_fees(
  p_base_delivery_fee_kobo bigint,
  p_per_km_fee_kobo bigint,
  p_rider_base_fee_kobo bigint,
  p_rider_per_km_fee_kobo bigint,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_keys text[] := array['delivery_base_fee_kobo', 'delivery_per_km_fee_kobo', 'rider_base_fee_kobo', 'rider_per_km_fee_kobo'];
  v_before jsonb;
  v_after jsonb;
  v_reason text;
  v_target_id uuid;
  v_area_count integer;
begin
  perform _assert_admin_actor('admin_set_delivery_fees', p_actor_id, 'finance');
  v_reason := _admin_reason('admin_set_delivery_fees', p_reason, true);

  if p_base_delivery_fee_kobo is null or p_base_delivery_fee_kobo not between 0 and 10000000
     or p_per_km_fee_kobo is null or p_per_km_fee_kobo not between 0 and 10000000
     or p_rider_base_fee_kobo is null or p_rider_base_fee_kobo not between 0 and 10000000
     or p_rider_per_km_fee_kobo is null or p_rider_per_km_fee_kobo not between 0 and 10000000 then
    raise exception 'admin_set_delivery_fees: every fee must be between 0 and 10000000 kobo (NGN 100,000)'
      using errcode = 'check_violation';
  end if;

  perform 1 from platform_settings where key = any(v_keys) order by key for update;
  if (select count(*) from platform_settings where key = any(v_keys)) <> 4 then
    raise exception 'admin_set_delivery_fees: global delivery fees are not configured'
      using errcode = 'no_data_found';
  end if;

  select jsonb_build_object(
    'baseDeliveryFeeKobo', max(value_int) filter (where key = 'delivery_base_fee_kobo'),
    'perKmFeeKobo', max(value_int) filter (where key = 'delivery_per_km_fee_kobo'),
    'riderBaseFeeKobo', max(value_int) filter (where key = 'rider_base_fee_kobo'),
    'riderPerKmFeeKobo', max(value_int) filter (where key = 'rider_per_km_fee_kobo')
  ) into v_before
  from platform_settings where key = any(v_keys);

  v_after := jsonb_build_object(
    'baseDeliveryFeeKobo', p_base_delivery_fee_kobo,
    'perKmFeeKobo', p_per_km_fee_kobo,
    'riderBaseFeeKobo', p_rider_base_fee_kobo,
    'riderPerKmFeeKobo', p_rider_per_km_fee_kobo
  );
  if v_before = v_after then
    return jsonb_build_object('deliveryAreasUpdated', 0);
  end if;

  select id into v_target_id from platform_settings where key = 'delivery_base_fee_kobo';
  update platform_settings
  set value_int = case key
        when 'delivery_base_fee_kobo' then p_base_delivery_fee_kobo
        when 'delivery_per_km_fee_kobo' then p_per_km_fee_kobo
        when 'rider_base_fee_kobo' then p_rider_base_fee_kobo
        when 'rider_per_km_fee_kobo' then p_rider_per_km_fee_kobo
      end,
      updated_at = now(),
      updated_by = p_actor_id
  where key = any(v_keys);

  update service_areas
  set base_delivery_fee_kobo = p_base_delivery_fee_kobo,
      per_km_fee_kobo = p_per_km_fee_kobo,
      rider_base_fee_kobo = p_rider_base_fee_kobo,
      rider_per_km_fee_kobo = p_rider_per_km_fee_kobo;
  get diagnostics v_area_count = row_count;

  perform _write_admin_audit(p_actor_id, 'delivery_fees.update', 'platform_setting', v_target_id, v_reason,
    jsonb_build_object('before', v_before, 'after', v_after, 'deliveryAreasUpdated', v_area_count));
  return jsonb_build_object('deliveryAreasUpdated', v_area_count);
end;
$$;

comment on function admin_set_delivery_fees(bigint, bigint, bigint, bigint, text, uuid) is
  'Sets the platform-wide customer delivery and rider pay rates, mirrors them to every service area, and audits before/after. Customer rates are stored on new orders; rider rates are read when a rider accepts an order. Service-role-created areas inherit the current rates. Finance tier only.';

revoke execute on function admin_set_delivery_fees(bigint, bigint, bigint, bigint, text, uuid) from public, anon, authenticated;
grant execute on function admin_set_delivery_fees(bigint, bigint, bigint, bigint, text, uuid) to service_role;

create function admin_set_service_area_active(
  p_service_area_id uuid,
  p_is_active boolean,
  p_reason text,
  p_actor_id uuid
)
returns service_areas
language plpgsql
security definer
set search_path = public
as $$
declare
  v_area service_areas;
  v_reason text;
  v_before_active boolean;
begin
  perform _assert_admin_actor('admin_set_service_area_active', p_actor_id, 'finance');
  v_reason := _admin_reason('admin_set_service_area_active', p_reason, true);
  if p_is_active is null then
    raise exception 'admin_set_service_area_active: is_active is required' using errcode = 'check_violation';
  end if;

  select * into v_area from service_areas where id = p_service_area_id for update;
  if not found then
    raise exception 'admin_set_service_area_active: service area % does not exist', p_service_area_id
      using errcode = 'no_data_found';
  end if;
  if v_area.is_active = p_is_active then
    return v_area;
  end if;

  v_before_active := v_area.is_active;
  update service_areas set is_active = p_is_active where id = p_service_area_id returning * into v_area;
  perform _write_admin_audit(p_actor_id, 'service_area.update', 'service_area', p_service_area_id, v_reason,
    jsonb_build_object('name', v_area.name, 'before_is_active', v_before_active, 'after_is_active', p_is_active));
  return v_area;
end;
$$;

revoke execute on function admin_set_service_area_active(uuid, boolean, text, uuid) from public, anon, authenticated;
grant execute on function admin_set_service_area_active(uuid, boolean, text, uuid) to service_role;

-- Keep the old RPC working for older app deployments, but make its fee inputs
-- global too. This prevents a still-running branch from creating per-area
-- rates after the shared database migration is applied.
create or replace function admin_update_service_area(
  p_service_area_id uuid,
  p_base_delivery_fee_kobo bigint,
  p_per_km_fee_kobo bigint,
  p_rider_base_fee_kobo bigint,
  p_rider_per_km_fee_kobo bigint,
  p_is_active boolean,
  p_reason text,
  p_actor_id uuid
)
returns service_areas
language plpgsql
security definer
set search_path = public
as $$
begin
  perform admin_set_delivery_fees(
    p_base_delivery_fee_kobo,
    p_per_km_fee_kobo,
    p_rider_base_fee_kobo,
    p_rider_per_km_fee_kobo,
    p_reason,
    p_actor_id
  );
  return admin_set_service_area_active(p_service_area_id, p_is_active, p_reason, p_actor_id);
end;
$$;

comment on function admin_update_service_area(uuid, bigint, bigint, bigint, bigint, boolean, text, uuid) is
  'Compatibility RPC for older app deployments. Fee arguments update the global rates and every service area; p_is_active changes only the selected area.';
