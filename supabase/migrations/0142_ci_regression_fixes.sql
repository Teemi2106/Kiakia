-- CI regression fixes after the 0139 global delivery fee migration.
-- Existing deployed migrations stay immutable; this migration hardens the
-- new definer functions and keeps the legacy service-area RPC's errors stable.

alter function public._service_area_apply_global_delivery_fees()
  set search_path = pg_catalog, public, pg_temp;
alter function public.admin_set_delivery_fees(bigint, bigint, bigint, bigint, text, uuid)
  set search_path = pg_catalog, public, pg_temp;
alter function public.admin_set_service_area_active(uuid, boolean, text, uuid)
  set search_path = pg_catalog, public, pg_temp;
alter function public.admin_update_service_area(uuid, bigint, bigint, bigint, bigint, boolean, text, uuid)
  set search_path = pg_catalog, public, pg_temp;
alter function public.admin_dispatch_health()
  set search_path = pg_catalog, public, pg_temp;

create or replace function public.vendor_update_prep_estimate(p_order_id uuid, p_ready_in_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  o public.orders;
  od public.order_dispatch;
  v_old timestamptz;
  v_new timestamptz;
  v_n integer;
  v_start timestamptz;
  v_notified boolean := false;
begin
  if p_ready_in_minutes is null or p_ready_in_minutes < 1 or p_ready_in_minutes > 180 then
    raise exception 'vendor_update_prep_estimate: ready_in_minutes must be between 1 and 180'
      using errcode = 'check_violation';
  end if;

  o := public._vendor_order_guard('vendor_update_prep_estimate', p_order_id, true);
  if o.delivery_by = 'vendor' then
    raise exception 'vendor_update_prep_estimate: self-delivery orders do not use rider dispatch estimates'
      using errcode = 'check_violation';
  end if;
  if o.status not in ('accepted', 'preparing') then
    raise exception 'vendor_update_prep_estimate: the order is not being prepared' using errcode = 'check_violation';
  end if;

  select count(*)::integer into v_n
  from public.dispatch_events where order_id = o.id and event = 'prep_estimate_changed';
  if v_n >= 10 then
    raise exception 'vendor_update_prep_estimate: too many changes for this order' using errcode = 'P0429';
  end if;

  v_old := coalesce(
    o.expected_ready_at,
    coalesce(o.accepted_at, o.created_at)
      + make_interval(mins => coalesce(o.prep_minutes, (select avg_prep_mins from public.vendors where id = o.vendor_id)))
  );
  v_new := now() + make_interval(mins => p_ready_in_minutes);

  update public.orders
  set prep_minutes = p_ready_in_minutes,
      expected_ready_at = v_new
  where id = o.id;

  select * into od from public.order_dispatch where order_id = o.id for update;
  if not found then
    insert into public.order_dispatch (order_id, state)
    values (o.id, case when o.rider_id is null then 'scheduled' else 'assigned' end)
    returning * into od;
  end if;
  update public.order_dispatch set expected_ready_at = v_new where order_id = o.id;
  perform public._dispatch_recompute_start(o.id, true);
  select start_at into v_start from public.order_dispatch where order_id = o.id;

  perform public._dispatch_log(o.id, 'prep_estimate_changed',
    jsonb_build_object('old', v_old, 'new', v_new, 'ready_in_minutes', p_ready_in_minutes), null, o.rider_id);

  if o.rider_id is not null and abs(extract(epoch from (v_new - v_old))) >= 180 then
    perform public._dispatch_notify_rider(o.id, o.rider_id,
      case when v_new > v_old then 'Food will be ready later' else 'Food will be ready sooner' end,
      format('Order %s: food should be ready at about %s.', o.code, to_char(v_new at time zone 'Africa/Lagos', 'HH24:MI')),
      'order_prep_update', 'order:' || o.id::text || ':prep:' || (v_n + 1)::text);
    v_notified := true;
  end if;

  return jsonb_build_object('order_id', o.id, 'expected_ready_at', v_new, 'start_at', v_start,
                            'rider_notified', v_notified);
end;
$$;

create or replace function public.admin_update_service_area(
  p_service_area_id uuid,
  p_base_delivery_fee_kobo bigint,
  p_per_km_fee_kobo bigint,
  p_rider_base_fee_kobo bigint,
  p_rider_per_km_fee_kobo bigint,
  p_is_active boolean,
  p_reason text,
  p_actor_id uuid
)
returns public.service_areas
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text;
begin
  -- Preserve the compatibility RPC's own authorization and validation errors
  -- before delegating to the newer, separately audited global fee operations.
  perform public._assert_admin_actor('admin_update_service_area', p_actor_id, 'finance');
  v_reason := public._admin_reason('admin_update_service_area', p_reason, true);

  perform public.admin_set_delivery_fees(
    p_base_delivery_fee_kobo,
    p_per_km_fee_kobo,
    p_rider_base_fee_kobo,
    p_rider_per_km_fee_kobo,
    v_reason,
    p_actor_id
  );
  return public.admin_set_service_area_active(p_service_area_id, p_is_active, v_reason, p_actor_id);
end;
$$;
