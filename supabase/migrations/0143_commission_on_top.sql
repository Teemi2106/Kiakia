-- Customer-facing food prices include vendor commission. The vendor's
-- entered subtotal is snapshotted for payout; existing orders remain on the
-- original commission-deducted terms.
alter table orders add column vendor_subtotal_kobo bigint
  check (vendor_subtotal_kobo >= 0 and vendor_subtotal_kobo <= subtotal_kobo);

comment on column orders.vendor_subtotal_kobo is
  'Vendor-entered food subtotal for orders priced with commission on top. NULL on older orders, which keep the original payout rule.';

create function customer_price_kobo(p_vendor_price_kobo bigint, p_commission_bps integer)
returns bigint
language sql
immutable
strict
set search_path = public
as $$
  select p_vendor_price_kobo + round(p_vendor_price_kobo * p_commission_bps / 10000.0)::bigint;
$$;

comment on function customer_price_kobo(bigint, integer) is
  'Adds vendor commission to one item or option price, rounding to the nearest kobo.';
revoke execute on function customer_price_kobo(bigint, integer) from public, anon, authenticated;

create function get_customer_menu_prices(p_item_ids uuid[])
returns table(menu_item_id uuid, price_kobo bigint)
language sql
stable
security definer
set search_path = public
as $$
  select mi.id, customer_price_kobo(mi.price_kobo, v.commission_bps)
  from menu_items mi
  join vendors v on v.id = mi.vendor_id
  where mi.id = any(p_item_ids)
    and mi.is_available
    and v.status = 'active';
$$;
revoke execute on function get_customer_menu_prices(uuid[]) from public, anon;
grant execute on function get_customer_menu_prices(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION public.place_order(p_cart_id uuid, p_delivery_address jsonb, p_delivery_location geography, p_delivery_note text DEFAULT NULL::text)
 RETURNS orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_cart               carts;
  v_vendor              vendors;
  v_area                service_areas;
  v_distance_m          double precision;
  v_subtotal_kobo       bigint;
  v_vendor_subtotal_kobo bigint;
  v_delivery_fee_kobo   bigint;
  v_service_fee_kobo    bigint;
  v_total_kobo          bigint;
  v_order               orders;
begin
  perform _assert_active_caller();

  select * into v_cart from carts where id = p_cart_id for update;
  if not found then
    raise exception 'place_order: cart % does not exist', p_cart_id;
  end if;
  if v_cart.customer_id is distinct from auth.uid() then
    raise exception 'place_order: cart % does not belong to the caller', p_cart_id;
  end if;
  if v_cart.status <> 'open' then
    raise exception 'place_order: cart % is not open (status=%)', p_cart_id, v_cart.status;
  end if;
  if v_cart.vendor_id is null then
    raise exception 'place_order: cart % has no vendor set (empty cart)', p_cart_id;
  end if;

  select * into v_vendor from vendors where id = v_cart.vendor_id;
  if not found or v_vendor.status <> 'active' or not v_vendor.is_accepting_orders then
    raise exception 'place_order: vendor is not currently accepting orders';
  end if;
  if v_vendor.location is null then
    raise exception 'place_order: vendor has no location set, cannot compute delivery distance';
  end if;

  select * into v_area
  from service_areas
  where is_active and st_contains(polygon::geometry, p_delivery_location::geometry)
  limit 1;

  if not found then
    raise exception 'place_order: delivery address is outside every active service area'
      using errcode = 'check_violation';
  end if;

  if not exists (select 1 from cart_items where cart_id = p_cart_id) then
    raise exception 'place_order: cart % has no items', p_cart_id;
  end if;

  if exists (
    select 1
    from cart_items ci
    where ci.cart_id = p_cart_id
      and not exists (
        select 1 from menu_items mi
        where mi.id = ci.menu_item_id
          and mi.vendor_id = v_cart.vendor_id
          and mi.is_available
      )
  ) then
    raise exception 'place_order: cart % has an item that is no longer available from this vendor', p_cart_id
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1
    from cart_items ci
    cross join lateral jsonb_array_elements(ci.options_snapshot) elem
    where ci.cart_id = p_cart_id
      and not exists (
        select 1
        from options o
        join option_groups og on og.id = o.group_id
        where o.id = (elem ->> 'optionId')::uuid
          and og.menu_item_id = ci.menu_item_id
          and o.is_available
      )
  ) then
    raise exception 'place_order: cart % has an option that is no longer available for its item', p_cart_id
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(
    (mi.price_kobo + coalesce((
      select sum(o.price_delta_kobo)
      from jsonb_array_elements(ci.options_snapshot) elem
      join options o on o.id = (elem ->> 'optionId')::uuid
      join option_groups og on og.id = o.group_id and og.menu_item_id = ci.menu_item_id
      where o.is_available
    ), 0)) * ci.qty
  ), 0)
  into v_subtotal_kobo
  from cart_items ci
  join menu_items mi on mi.id = ci.menu_item_id and mi.vendor_id = v_cart.vendor_id and mi.is_available
  where ci.cart_id = p_cart_id;

  if v_subtotal_kobo < v_vendor.min_order_kobo then
    raise exception 'place_order: subtotal % kobo is below vendor %''s minimum order of % kobo',
      v_subtotal_kobo, v_vendor.id, v_vendor.min_order_kobo
      using errcode = 'check_violation';
  end if;

  -- Preserve the vendor-entered food total and charge commission on top of
  -- each displayed item and option price, rounded per unit.
  v_vendor_subtotal_kobo := v_subtotal_kobo;
  select coalesce(sum((
    customer_price_kobo(mi.price_kobo, v_vendor.commission_bps)
    + coalesce((
      select sum(customer_price_kobo(o.price_delta_kobo, v_vendor.commission_bps))
      from jsonb_array_elements(ci.options_snapshot) elem
      join options o on o.id = (elem ->> 'optionId')::uuid
      join option_groups og on og.id = o.group_id and og.menu_item_id = ci.menu_item_id
      where o.is_available
    ), 0)
  ) * ci.qty), 0)
  into v_subtotal_kobo
  from cart_items ci
  join menu_items mi on mi.id = ci.menu_item_id and mi.vendor_id = v_cart.vendor_id and mi.is_available
  where ci.cart_id = p_cart_id;

  v_distance_m := st_distance(v_vendor.location, p_delivery_location);

  -- 0077: the vendor's own delivery radius (Settings > Delivery zone) was
  -- collected and shown to the vendor as "customers outside this radius won't
  -- see your store" but never enforced; a 100 m radius still took an order
  -- 2.8 km away.
  if v_distance_m > v_vendor.delivery_radius_m then
    raise exception 'place_order: delivery address is outside this vendor''s delivery radius'
      using errcode = 'check_violation';
  end if;

  -- Always charged. No free-delivery waiver any more - see this
  -- migration's header for why.
  v_delivery_fee_kobo := v_area.base_delivery_fee_kobo + v_area.per_km_fee_kobo * ceil(v_distance_m / 1000.0)::bigint;

  -- 0092: the rate is the admin-set platform_settings row, read inside the
  -- same transaction that inserts the order; orders.service_fee_kobo
  -- snapshots the result. Seeded at 200 bps (the old hard-coded value).
  v_service_fee_kobo := round(v_subtotal_kobo * _platform_setting_int('service_fee_bps') / 10000.0);
  v_total_kobo := v_subtotal_kobo + v_delivery_fee_kobo + v_service_fee_kobo;

  insert into orders (
    customer_id, vendor_id, service_area_id, subtotal_kobo, vendor_subtotal_kobo, delivery_fee_kobo,
    service_fee_kobo, discount_kobo, total_kobo, delivery_address,
    delivery_location, delivery_note, distance_m
  ) values (
    auth.uid(), v_cart.vendor_id, v_area.id, v_subtotal_kobo, v_vendor_subtotal_kobo, v_delivery_fee_kobo,
    v_service_fee_kobo, 0, v_total_kobo, p_delivery_address,
    p_delivery_location, p_delivery_note, round(v_distance_m)
  )
  returning * into v_order;

  insert into order_delivery_codes (order_id, code)
  values (
    v_order.id,
    lpad((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % 10000)::text, 4, '0')
  );

  insert into order_items (order_id, menu_item_id, name_snapshot, unit_price_kobo, qty, options_snapshot, line_total_kobo)
  select
    v_order.id,
    ci.menu_item_id,
    mi.name,
    customer_price_kobo(mi.price_kobo, v_vendor.commission_bps) + coalesce((
      select sum(customer_price_kobo(o.price_delta_kobo, v_vendor.commission_bps))
      from jsonb_array_elements(ci.options_snapshot) elem
      join options o on o.id = (elem ->> 'optionId')::uuid
      join option_groups og on og.id = o.group_id and og.menu_item_id = ci.menu_item_id
      where o.is_available
    ), 0),
    ci.qty,
    ci.options_snapshot,
    (customer_price_kobo(mi.price_kobo, v_vendor.commission_bps) + coalesce((
      select sum(customer_price_kobo(o.price_delta_kobo, v_vendor.commission_bps))
      from jsonb_array_elements(ci.options_snapshot) elem
      join options o on o.id = (elem ->> 'optionId')::uuid
      join option_groups og on og.id = o.group_id and og.menu_item_id = ci.menu_item_id
      where o.is_available
    ), 0)) * ci.qty
  from cart_items ci
  join menu_items mi on mi.id = ci.menu_item_id and mi.vendor_id = v_cart.vendor_id and mi.is_available
  where ci.cart_id = p_cart_id;

  update carts set status = 'converted' where id = p_cart_id;

  return v_order;
end;
$function$;

CREATE OR REPLACE FUNCTION public._complete_delivery(p_order_id uuid, p_delivery_code text, p_actor_type text, p_actor_id uuid)
 RETURNS delivery_verification_result
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order               orders;
  v_vendor              vendors;
  v_commission_kobo     bigint;
  v_vendor_kobo         bigint;
  v_rider_kobo          bigint;
  v_platform_kobo       bigint;
  v_vendor_account_id   uuid;
  v_rider_account_id    uuid;
  v_escrow_account_id   uuid;
  v_revenue_account_id  uuid;
  v_transaction_id      uuid;
  v_reference           text;
  v_stored_code         text;
  v_failed_attempts     integer;
  v_escrow_held_kobo    bigint;
  v_reset_marker_at     timestamptz;
  v_result              delivery_verification_result;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'verify_delivery_and_release_escrow: order % does not exist', p_order_id
      using errcode = 'no_data_found';
  end if;

  -- The caller (verify_delivery_and_release_escrow for the rider, or
  -- vendor_complete_self_delivery for the vendor) has already authenticated the
  -- actor and holds the order lock. Whoever it is must be the party this order
  -- is delivered by.
  if (v_order.delivery_by = 'vendor') is distinct from (p_actor_type = 'vendor') then
    raise exception '_complete_delivery: % may not complete order % (delivered by %)', p_actor_type, p_order_id, v_order.delivery_by;
  end if;

  v_reference := v_order.code || '-escrow';

  if exists (select 1 from transactions where reference = v_reference) then
    select * into v_order from orders where id = p_order_id;
    v_result.code_matched := true;
    v_result.order_row := v_order;
    return v_result;
  end if;

  if v_order.status <> 'arrived' then
    raise exception 'verify_delivery_and_release_escrow: order is not yet marked arrived (status=%)', v_order.status;
  end if;

  if v_order.payment_status <> 'paid' then
    raise exception 'verify_delivery_and_release_escrow: order % payment_status is not paid (status=%)',
      p_order_id, v_order.payment_status;
  end if;

  -- 0057 TASK 1 fix: require actor_type = 'admin' on the reset-marker row,
  -- matching what admin_reset_delivery_code_attempts() (0031) has always
  -- actually written, instead of trusting any order_events row carrying
  -- this meta key regardless of who wrote it. See this migration's header
  -- for the full reasoning and the current non-exploitability analysis.
  select max(at) into v_reset_marker_at
  from order_events
  where order_id = p_order_id
    and actor_type = 'admin'
    and (meta ->> 'delivery_code_attempts_reset')::boolean is true;

  select count(*) into v_failed_attempts
  from order_events
  where order_id = p_order_id
    and (meta ->> 'delivery_code_failed')::boolean is true
    and at >= v_order.arrived_at
    and at > coalesce(v_reset_marker_at, '-infinity'::timestamptz);

  if v_failed_attempts >= 5 then
    raise exception 'verify_delivery_and_release_escrow: too many incorrect delivery-code attempts for order %', p_order_id;
  end if;

  select code into v_stored_code from order_delivery_codes where order_id = p_order_id;
  if v_stored_code is null then
    raise exception 'verify_delivery_and_release_escrow: no delivery code exists for order %', p_order_id;
  end if;

  if p_delivery_code is distinct from v_stored_code then
    insert into order_events (order_id, from_status, to_status, actor_type, actor_id, meta)
    values (p_order_id, v_order.status, v_order.status, p_actor_type, p_actor_id, jsonb_build_object('delivery_code_failed', true));

    v_result.code_matched := false;
    v_result.order_row := v_order;
    return v_result;
  end if;

  select * into v_vendor from vendors where id = v_order.vendor_id;
  if not found then
    raise exception 'verify_delivery_and_release_escrow: vendor % does not exist', v_order.vendor_id;
  end if;

  select id into v_escrow_account_id from accounts where owner_type = 'platform' and owner_id is null and kind = 'escrow';
  if v_escrow_account_id is null then
    raise exception 'verify_delivery_and_release_escrow: platform escrow account is not seeded';
  end if;

  select coalesce(sum(amount_kobo), 0) into v_escrow_held_kobo
  from ledger_entries
  where order_id = p_order_id
    and account_id = v_escrow_account_id
    and direction = 'credit'
    and entry_type = 'payment_capture';

  if v_escrow_held_kobo <> v_order.total_kobo then
    raise exception 'verify_delivery_and_release_escrow: escrow for order % holds % kobo but total_kobo is % - refusing to release',
      p_order_id, v_escrow_held_kobo, v_order.total_kobo;
  end if;

  -- v_rider_kobo comes from rider_fee_kobo (set by accept_dispatch_offer(),
  -- 0044) instead of delivery_fee_kobo - see 0044's own file header for
  -- why the two were conflated before. v_platform_kobo remains the
  -- RESIDUAL (total_kobo - vendor - rider), unchanged from 0020: this is
  -- what makes a free-delivery order (delivery_fee_kobo = 0, but
  -- rider_fee_kobo > 0) still balance - the platform's share simply
  -- absorbs the difference, exactly as it already absorbs discount_kobo.
  -- New orders snapshot the vendor-entered subtotal. Older orders keep
  -- their original deduction rule.
  v_commission_kobo := case
    when v_order.vendor_subtotal_kobo is null then round(v_order.subtotal_kobo * v_vendor.commission_bps / 10000.0)::bigint
    else v_order.subtotal_kobo - v_order.vendor_subtotal_kobo
  end;
  v_vendor_kobo := v_order.subtotal_kobo - v_commission_kobo;
  if v_order.delivery_by = 'vendor' then
    -- No rider is paid; the vendor keeps the delivery fee (see
    -- _self_delivery_vendor_extra_kobo - the one place that rule lives).
    v_rider_kobo := 0;
    v_vendor_kobo := v_vendor_kobo + _self_delivery_vendor_extra_kobo(v_order);
  else
    v_rider_kobo := v_order.rider_fee_kobo;
  end if;
  v_platform_kobo := v_order.total_kobo - v_vendor_kobo - v_rider_kobo;

  if v_vendor_kobo < 0 or v_rider_kobo < 0 or v_platform_kobo < 0 then
    raise exception 'verify_delivery_and_release_escrow: computed a negative payout share for order % (vendor=%, rider=%, platform=%) - refusing to release',
      p_order_id, v_vendor_kobo, v_rider_kobo, v_platform_kobo;
  end if;

  select id into v_vendor_account_id from accounts where owner_type = 'vendor' and owner_id = v_order.vendor_id and kind = 'available';
  if v_vendor_account_id is null then
    insert into accounts (owner_type, owner_id, kind) values ('vendor', v_order.vendor_id, 'available')
    on conflict (owner_type, owner_id, kind) do nothing;
    select id into v_vendor_account_id from accounts where owner_type = 'vendor' and owner_id = v_order.vendor_id and kind = 'available';
  end if;

  if v_order.delivery_by = 'rider' then
    select id into v_rider_account_id from accounts where owner_type = 'rider' and owner_id = v_order.rider_id and kind = 'available';
    if v_rider_account_id is null then
      insert into accounts (owner_type, owner_id, kind) values ('rider', v_order.rider_id, 'available')
      on conflict (owner_type, owner_id, kind) do nothing;
      select id into v_rider_account_id from accounts where owner_type = 'rider' and owner_id = v_order.rider_id and kind = 'available';
    end if;
  end if;

  select id into v_revenue_account_id from accounts where owner_type = 'platform' and owner_id is null and kind = 'revenue';
  if v_revenue_account_id is null then
    raise exception 'verify_delivery_and_release_escrow: platform revenue account is not seeded';
  end if;

  insert into transactions (kind, reference, order_id, description)
  values ('escrow_release', v_reference, p_order_id, case when v_order.delivery_by = 'vendor' then 'Escrow released on delivery-code verification (vendor self-delivery: delivery fee to vendor)' else 'Escrow released on delivery-code verification' end)
  returning id into v_transaction_id;

  insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
  values (v_transaction_id, v_escrow_account_id, 'debit', v_order.total_kobo, 'escrow_release', p_order_id);

  insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
  select v_transaction_id, v_vendor_account_id, 'credit', v_vendor_kobo, 'escrow_release', p_order_id
  where v_vendor_kobo > 0;

  insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
  select v_transaction_id, v_rider_account_id, 'credit', v_rider_kobo, 'escrow_release', p_order_id
  where v_rider_kobo > 0;

  insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
  select v_transaction_id, v_revenue_account_id, 'credit', v_platform_kobo, 'escrow_release', p_order_id
  where v_platform_kobo > 0;

  v_order := transition_order(p_order_id, 'delivered', p_actor_type, p_actor_id, jsonb_build_object('delivery_code_verified', true));
  v_result.code_matched := true;
  v_result.order_row := v_order;
  return v_result;
end;
$function$;
