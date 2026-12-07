-- Payment capture must be backed by a server-verified Monnify receipt whose
-- identity, currency and amount agree with the RPC arguments. The Edge
-- Function and customer return path both validate this data; this database
-- boundary independently checks that neither caller can pass a mismatched
-- amount or bind a receipt to another order.
--
-- The provider verification itself remains an application responsibility:
-- only service_role can call this RPC, and callers must supply the raw result
-- returned by Monnify's transaction verification endpoint.
--
-- This is forward-only for routine releases. It changes no columns and does
-- not rewrite existing financial records. Do not restore the 0045 wrapper as
-- a rollback: that would remove the receipt checks. If deployment exposes a
-- defect, use a reviewed forward migration that retains these checks.

create or replace function capture_payment(
  p_order_id        uuid,
  p_provider_ref    text,
  p_idempotency_key text,
  p_amount_kobo     bigint,
  p_raw             jsonb,
  p_provider        text default 'monnify',
  p_channel         text default null
)
returns orders
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_order               orders;
  v_payment             payments;
  v_verified_amount     numeric;
  v_verified_amount_kobo numeric;
  v_verified_status     text;
begin
  if p_provider is distinct from 'monnify' then
    raise exception 'capture_payment: unsupported payment provider %', p_provider
      using errcode = '22023';
  end if;

  if p_provider_ref is null or btrim(p_provider_ref) = ''
     or p_idempotency_key is null or btrim(p_idempotency_key) = ''
     or p_amount_kobo is null or p_amount_kobo <= 0
     or p_raw is null or jsonb_typeof(p_raw) is distinct from 'object' then
    raise exception 'capture_payment: a valid provider reference, order key, positive Kobo amount and receipt are required'
      using errcode = '22023';
  end if;

  -- Use the same lock order as the underlying capture function. Cancellation
  -- and a payment callback are therefore serialized on the order row.
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'capture_payment: order % does not exist', p_order_id
      using errcode = 'no_data_found';
  end if;

  if p_idempotency_key is distinct from v_order.code then
    raise exception 'capture_payment: payment reference does not match the order'
      using errcode = 'check_violation';
  end if;

  select * into v_payment
  from payments
  where idempotency_key = p_idempotency_key
  for update;
  if not found then
    raise exception 'capture_payment: no payment row found for idempotency key %', p_idempotency_key
      using errcode = 'no_data_found';
  end if;

  if v_payment.order_id is distinct from p_order_id or v_payment.provider is distinct from p_provider then
    raise exception 'capture_payment: payment row does not belong to this order and provider'
      using errcode = 'check_violation';
  end if;

  if v_payment.status not in ('pending', 'success') then
    raise exception 'capture_payment: payment row is not capturable (status=%)', v_payment.status
      using errcode = 'check_violation';
  end if;

  v_verified_status := p_raw ->> 'paymentStatus';
  if p_raw ->> 'currency' is distinct from 'NGN'
     or (v_verified_status is distinct from 'PAID'
         and v_verified_status is distinct from 'OVERPAID'
         and v_verified_status is distinct from 'PARTIALLY_PAID')
     or p_raw ->> 'transactionReference' is distinct from p_provider_ref
     or p_raw ->> 'paymentReference' is distinct from v_order.code
     or jsonb_typeof(p_raw -> 'amountPaid') is distinct from 'number' then
    raise exception 'capture_payment: receipt is not a matching, verified NGN payment'
      using errcode = '22023';
  end if;

  begin
    v_verified_amount := (p_raw ->> 'amountPaid')::numeric;
  exception when others then
    raise exception 'capture_payment: verified amount is not a valid decimal Naira value'
      using errcode = '22023';
  end;

  v_verified_amount_kobo := v_verified_amount * 100;
  if v_verified_amount_kobo <= 0
     or v_verified_amount_kobo > 9007199254740991
     or v_verified_amount_kobo <> trunc(v_verified_amount_kobo)
     or v_verified_amount_kobo <> p_amount_kobo::numeric then
    raise exception 'capture_payment: receipt amount does not equal the positive Kobo amount supplied'
      using errcode = '22023';
  end if;

  -- Keep the existing wallet-paid duplicate handling, but only after the
  -- receipt has passed every verification check above.
  if v_verified_status in ('PAID', 'OVERPAID')
     and v_order.payment_method = 'wallet' and v_order.payment_status = 'paid' then
    raise warning 'capture_payment: order % was already paid from the customer wallet; provider payment % requires reconciliation',
      p_order_id, p_provider_ref;

    insert into order_events (order_id, from_status, to_status, actor_type, actor_id, meta)
    values (p_order_id, v_order.status, v_order.status, 'system', null, jsonb_build_object(
      'duplicate_capture_attempt', true,
      'already_paid_via', 'wallet',
      'new_provider_ref', p_provider_ref,
      'new_amount_kobo', p_amount_kobo
    ));

    update payments
    set status = 'success', channel = p_channel, raw = p_raw, provider_ref = p_provider_ref
    where id = v_payment.id and status = 'pending';

    return v_order;
  end if;

  -- A verified provider payment can arrive after cancellation or another
  -- terminal transition won the race. Preserve its raw receipt and an
  -- idempotent audit event for reconciliation, but never place the order or
  -- move funds into escrow automatically. The business must reconcile these
  -- late receipts; they are not silently credited or discarded.
  if v_payment.status = 'pending'
     and (v_order.status <> 'draft' or v_order.payment_status <> 'pending') then
    update payments set raw = p_raw where id = v_payment.id;

    if not exists (
      select 1 from order_events
      where order_id = p_order_id
        and meta ->> 'payment_reconciliation_required' = 'true'
        and meta ->> 'provider_ref' = p_provider_ref
        and meta ->> 'paid_amount_kobo' = p_amount_kobo::text
        and meta ->> 'provider_status' = v_verified_status
    ) then
      insert into order_events (order_id, from_status, to_status, actor_type, actor_id, meta)
      values (p_order_id, v_order.status, v_order.status, 'system', null, jsonb_build_object(
        'payment_reconciliation_required', true,
        'reason', 'verified_payment_for_non_pending_order',
        'provider', p_provider,
        'provider_ref', p_provider_ref,
        'provider_status', v_verified_status,
        'paid_amount_kobo', p_amount_kobo,
        'expected_total_kobo', v_order.total_kobo
      ));
    end if;

    return v_order;
  end if;

  -- PARTIALLY_PAID is an open provider transaction, not a settled amount.
  -- Store an idempotent observation and wait for Monnify's final status. This
  -- avoids crediting an installment to the wallet and then counting it again
  -- if the same provider transaction later completes with a cumulative total.
  if v_verified_status = 'PARTIALLY_PAID' and v_payment.status = 'pending' then
    update payments set raw = p_raw where id = v_payment.id;

    if not exists (
      select 1 from order_events
      where order_id = p_order_id
        and meta ->> 'partial_payment_observation' = 'true'
        and meta ->> 'provider_ref' = p_provider_ref
        and meta ->> 'paid_amount_kobo' = p_amount_kobo::text
    ) then
      insert into order_events (order_id, from_status, to_status, actor_type, actor_id, meta)
      values (p_order_id, v_order.status, v_order.status, 'system', null, jsonb_build_object(
        'partial_payment_observation', true,
        'provider', p_provider,
        'provider_ref', p_provider_ref,
        'provider_status', v_verified_status,
        'paid_amount_kobo', p_amount_kobo,
        'expected_total_kobo', v_order.total_kobo
      ));
    end if;

    return v_order;
  end if;

  return _capture_payment_via_provider(
    p_order_id, p_provider_ref, p_idempotency_key, p_amount_kobo, p_raw, p_provider, p_channel
  );
end;
$function$;

comment on function capture_payment(uuid, text, text, bigint, jsonb, text, text) is
  'Service-role only. Validates the verified Monnify receipt identity, NGN currency and exact Kobo amount against the order/payment row. Final PAID/OVERPAID receipts delegate to the atomic capture function; PARTIALLY_PAID receipts are recorded idempotently without ledger movement; late receipts for non-pending orders are retained for reconciliation and never fulfil the order.';

revoke execute on function capture_payment(uuid, text, text, bigint, jsonb, text, text) from public, anon, authenticated;
grant execute on function capture_payment(uuid, text, text, bigint, jsonb, text, text) to service_role;

-- The helper is intentionally reachable only through the validated wrapper;
-- SECURITY DEFINER capture_payment() executes it as its owner.
revoke execute on function _capture_payment_via_provider(uuid, text, text, bigint, jsonb, text, text)
  from public, anon, authenticated, service_role;
