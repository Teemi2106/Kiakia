-- pgTAP: capture_payment() — the only writer of a payment's success state
-- and the ledger entries that come with it (current logic in
-- 0117_wallet_split_payment.sql and receipt validation in
-- 0136_validate_payment_capture_receipt.sql). Same caveat as the other
-- files in this directory: not executed here (no Docker/Supabase CLI in
-- this environment), run via `supabase test db` or CI's `pgtap` job.
--
-- What this actually protects, in order of how bad getting it wrong would
-- be: (1) a customer must never be able to fabricate "my payment
-- succeeded" — service_role only; (2) every capture must produce a
-- balanced double-entry pair, never a lone debit or credit; (3) a
-- duplicate webhook delivery (Monnify *will* retry) must not double-credit
-- the platform escrow account; (4) underpayments go to the customer wallet
-- without placing the order, overpayment excess goes to the wallet, and
-- terminal-order receipts are held for reconciliation.

begin;
select plan(33);

select tests.create_supabase_user('customer_a');
select tests.create_supabase_user('vendor_owner_a');

insert into vendors (id, owner_user_id, name, slug, status, commission_bps)
values ('00000000-0000-7000-8000-000000000020', tests.get_supabase_uid('vendor_owner_a'), 'Test Vendor', 'test-vendor-capture', 'active', 1500);

-- Starts 'draft' — capture_payment() ends by transitioning draft -> placed
-- (only a legal edge in order_status_transitions), so the fixture must
-- start there for a real (non-mocked) transition_order() call to succeed.
insert into orders (id, code, customer_id, vendor_id, status, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, delivery_address, delivery_location)
values (
  '00000000-0000-7000-8000-000000000021',
  'KK-CAP-1',
  tests.get_supabase_uid('customer_a'),
  '00000000-0000-7000-8000-000000000020',
  'draft', 500000, 50000, 10000, 0, 560000,
  '{"line1": "1 Test Street"}'::jsonb,
  st_geogfromtext('POINT(7.45 9.05)')
);

insert into payments (id, order_id, provider, provider_ref, amount_kobo, status, idempotency_key)
values ('00000000-0000-7000-8000-000000000022', '00000000-0000-7000-8000-000000000021', 'monnify', 'mnfy-ref-cap-1', 560000, 'pending', 'KK-CAP-1');

-- A customer (or any `authenticated` caller) must never be able to
-- fabricate a successful payment — execute is revoked from authenticated,
-- granted to service_role only (0010_capture_payment.sql's file header).
select tests.authenticate_as('customer_a');
select throws_ok(
  $$ select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000021'::uuid, p_provider_ref => 'mnfy-ref-cap-1', p_idempotency_key => 'KK-CAP-1',
    p_amount_kobo => 560000, p_raw => '{}'::jsonb, p_provider => 'monnify', p_channel => 'card'
  ) $$,
  '42501',
  null,
  'capture_payment is revoked from authenticated — only service_role may call it'
);
select tests.clear_authentication();

-- The Monnify webhook handler calls this via the service-role client.
select tests.authenticate_as_service_role();
select ok(
  not has_function_privilege('service_role', 'public._capture_payment_via_provider(uuid, text, text, bigint, jsonb, text, text)', 'EXECUTE'),
  'the internal capture helper cannot be invoked directly by service_role'
);

select throws_ok(
  $$ select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000021'::uuid, p_provider_ref => 'mnfy-ref-cap-1', p_idempotency_key => 'KK-CAP-1',
    p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-1","paymentReference":"KK-CAP-1","amountPaid":5550.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  ) $$,
  '22023', null, 'capture rejects a supplied Kobo amount that differs from the verified receipt'
);

select is((select status from payments where id = '00000000-0000-7000-8000-000000000022'), 'pending', 'invalid receipt leaves the payment pending');
select is((select status from orders where id = '00000000-0000-7000-8000-000000000021'), 'draft', 'invalid receipt leaves the order in draft');
select is((select count(*)::int from ledger_entries where order_id = '00000000-0000-7000-8000-000000000021'), 0, 'invalid receipt writes no financial ledger entries');

select is(
  (select status from capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000021'::uuid, p_provider_ref => 'mnfy-ref-cap-1', p_idempotency_key => 'KK-CAP-1',
    p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-1","paymentReference":"KK-CAP-1","amountPaid":5600.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  )),
  'placed',
  'a successful capture transitions the order draft -> placed'
);

select is(
  (select status from payments where id = '00000000-0000-7000-8000-000000000022'),
  'success',
  'the payment row is marked success'
);

select is(
  (select count(*)::int from ledger_entries le join transactions t on t.id = le.transaction_id where t.reference = 'KK-CAP-1'),
  2,
  'exactly one debit + one credit ledger_entries row was created for the capture'
);

select is(
  (select coalesce(sum(amount_kobo) filter (where direction = 'debit'), 0) from ledger_entries le join transactions t on t.id = le.transaction_id where t.reference = 'KK-CAP-1'),
  (select coalesce(sum(amount_kobo) filter (where direction = 'credit'), 0) from ledger_entries le join transactions t on t.id = le.transaction_id where t.reference = 'KK-CAP-1'),
  'debits equal credits for the capture transaction (the ledger invariant, §9)'
);

-- A duplicate webhook delivery (Monnify retries on a slow 200) must be a
-- no-op, not a second capture — capture_payment() checks
-- payments.status = 'success' and short-circuits before touching the
-- ledger again.
select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000021'::uuid, p_provider_ref => 'mnfy-ref-cap-1', p_idempotency_key => 'KK-CAP-1',
    p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-1","paymentReference":"KK-CAP-1","amountPaid":5600.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  );

select is(
  (select count(*)::int from ledger_entries le join transactions t on t.id = le.transaction_id where t.reference = 'KK-CAP-1'),
  2,
  'a duplicate call with the same idempotency_key does not create a second pair of ledger entries'
);

-- A final provider receipt that is short of the card amount must not fulfil
-- the order; the verified amount is recorded and credited to the wallet.
insert into orders (id, code, customer_id, vendor_id, status, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, delivery_address, delivery_location)
values (
  '00000000-0000-7000-8000-000000000023',
  'KK-CAP-2',
  tests.get_supabase_uid('customer_a'),
  '00000000-0000-7000-8000-000000000020',
  'draft', 500000, 50000, 10000, 0, 560000,
  '{"line1": "1 Test Street"}'::jsonb,
  st_geogfromtext('POINT(7.45 9.05)')
);
insert into payments (id, order_id, provider, provider_ref, amount_kobo, status, idempotency_key)
values ('00000000-0000-7000-8000-000000000024', '00000000-0000-7000-8000-000000000023', 'monnify', 'mnfy-ref-cap-2', 400000, 'pending', 'KK-CAP-2');

select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000023'::uuid, p_provider_ref => 'mnfy-ref-cap-2', p_idempotency_key => 'KK-CAP-2',
    p_amount_kobo => 400000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-2","paymentReference":"KK-CAP-2","amountPaid":4000.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  );

-- 0075_payment_path_fixes.sql changed this deliberately: a card payment that
-- does not match the order total is no longer booked-and-flagged
-- (amount_mismatch, order placed) because that jammed escrow release later.
-- Underpaid: the order is NOT placed, the money that arrived is credited to
-- the customer's wallet, the payments row stays pending for a full retry, and
-- an order_events row records underpaid_capture.
select is(
  (select (meta ->> 'underpaid_capture')::boolean from order_events where order_id = '00000000-0000-7000-8000-000000000023' order by at desc limit 1),
  true,
  'an underpaid capture is flagged underpaid_capture on its order_events row (0075; replaces 0017''s amount_mismatch flag)'
);

select is(
  (select status::text from orders where id = '00000000-0000-7000-8000-000000000023'),
  'draft',
  'an underpaid capture does NOT place the order (0075)'
);

select is(
  (select status from payments where id = '00000000-0000-7000-8000-000000000024'),
  'pending',
  'an underpaid capture leaves the payments row pending so the customer can retry in full (0075)'
);

select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000023'::uuid, p_provider_ref => 'mnfy-ref-cap-2', p_idempotency_key => 'KK-CAP-2',
    p_amount_kobo => 400000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-2","paymentReference":"KK-CAP-2","amountPaid":4000.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  );

select is(
  (select coalesce(sum(le.amount_kobo) filter (where le.direction = 'credit'), 0)::bigint
   from ledger_entries le join accounts a on a.id = le.account_id
   where a.owner_type = 'customer' and a.owner_id = tests.get_supabase_uid('customer_a') and a.kind = 'wallet'
     and le.order_id = '00000000-0000-7000-8000-000000000023'),
  400000::bigint,
  'an underpaid capture and replay credit the actual received amount to the customer wallet exactly once'
);

-- Overpaid: escrow gets exactly total_kobo, the excess goes to the wallet in
-- the same balanced transaction, and the order is placed normally.
insert into orders (id, code, customer_id, vendor_id, status, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, delivery_address, delivery_location)
values (
  '00000000-0000-7000-8000-000000000025',
  'KK-CAP-3',
  tests.get_supabase_uid('customer_a'),
  '00000000-0000-7000-8000-000000000020',
  'draft', 500000, 50000, 10000, 0, 560000,
  '{"line1": "1 Test Street"}'::jsonb,
  st_geogfromtext('POINT(7.45 9.05)')
);
insert into payments (id, order_id, provider, provider_ref, amount_kobo, status, idempotency_key)
values ('00000000-0000-7000-8000-000000000026', '00000000-0000-7000-8000-000000000025', 'monnify', 'mnfy-ref-cap-3', 600000, 'pending', 'KK-CAP-3');

select capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000025'::uuid, p_provider_ref => 'mnfy-ref-cap-3', p_idempotency_key => 'KK-CAP-3',
  p_amount_kobo => 600000, p_raw => '{"paymentStatus":"OVERPAID","currency":"NGN","transactionReference":"mnfy-ref-cap-3","paymentReference":"KK-CAP-3","amountPaid":6000.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
);

select is(
  (select coalesce(sum(le.amount_kobo) filter (where le.direction = 'credit' and a.kind = 'escrow'), 0)::bigint
   from ledger_entries le join accounts a on a.id = le.account_id where le.order_id = '00000000-0000-7000-8000-000000000025'),
  560000::bigint,
  'an overpaid capture credits escrow exactly total_kobo, not the paid amount (0075)'
);

select is(
  (select coalesce(sum(le.amount_kobo) filter (where le.direction = 'credit' and a.kind = 'wallet'), 0)::bigint
   from ledger_entries le join accounts a on a.id = le.account_id where le.order_id = '00000000-0000-7000-8000-000000000025'),
  40000::bigint,
  'an overpaid capture credits the excess to the customer wallet (0075)'
);

-- A provider PARTIALLY_PAID receipt is an intermediate observation, not a
-- final settlement. It must not place the order or credit the wallet; a later
-- final receipt for the same provider transaction can still settle normally.
insert into orders (id, code, customer_id, vendor_id, status, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, delivery_address, delivery_location)
values (
  '00000000-0000-7000-8000-000000000029', 'KK-CAP-5', tests.get_supabase_uid('customer_a'),
  '00000000-0000-7000-8000-000000000020', 'draft', 500000, 50000, 10000, 0, 560000,
  '{"line1":"1 Test Street"}'::jsonb, st_geogfromtext('POINT(7.45 9.05)')
);
insert into payments (id, order_id, provider, provider_ref, amount_kobo, status, idempotency_key)
values ('00000000-0000-7000-8000-000000000030', '00000000-0000-7000-8000-000000000029', 'monnify', 'mnfy-ref-cap-5', 560000, 'pending', 'KK-CAP-5');

select is((select status from capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000029'::uuid, p_provider_ref => 'mnfy-ref-cap-5', p_idempotency_key => 'KK-CAP-5',
  p_amount_kobo => 400000, p_raw => '{"paymentStatus":"PARTIALLY_PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-5","paymentReference":"KK-CAP-5","amountPaid":4000.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
)), 'draft', 'partial provider receipt leaves the order in draft');
select is((select status from payments where id = '00000000-0000-7000-8000-000000000030'), 'pending', 'partial provider receipt leaves the payment pending');
select is((select raw ->> 'paymentStatus' from payments where id = '00000000-0000-7000-8000-000000000030'), 'PARTIALLY_PAID', 'partial provider receipt is retained for audit');
select is((select (meta ->> 'partial_payment_observation')::boolean from order_events where order_id = '00000000-0000-7000-8000-000000000029' order by at desc limit 1), true, 'partial provider receipt is explicitly recorded');
select is((select count(*)::int from ledger_entries where order_id = '00000000-0000-7000-8000-000000000029'), 0, 'partial provider receipt does not credit wallet or escrow');

select capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000029'::uuid, p_provider_ref => 'mnfy-ref-cap-5', p_idempotency_key => 'KK-CAP-5',
  p_amount_kobo => 400000, p_raw => '{"paymentStatus":"PARTIALLY_PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-5","paymentReference":"KK-CAP-5","amountPaid":4000.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
);
select is((select count(*)::int from order_events where order_id = '00000000-0000-7000-8000-000000000029' and meta ->> 'partial_payment_observation' = 'true'), 1, 'replayed partial receipt does not duplicate its audit event');

select is((select status from capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000029'::uuid, p_provider_ref => 'mnfy-ref-cap-5', p_idempotency_key => 'KK-CAP-5',
  p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-5","paymentReference":"KK-CAP-5","amountPaid":5600.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
)), 'placed', 'the same provider transaction can settle once Monnify confirms its final exact payment');

-- A verified card payment received after cancellation is retained for manual
-- reconciliation. It cannot move the order into fulfilment or escrow.
insert into orders (id, code, customer_id, vendor_id, status, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, delivery_address, delivery_location)
values (
  '00000000-0000-7000-8000-000000000027', 'KK-CAP-4', tests.get_supabase_uid('customer_a'),
  '00000000-0000-7000-8000-000000000020', 'cancelled_by_customer', 500000, 50000, 10000, 0, 560000,
  '{"line1":"1 Test Street"}'::jsonb, st_geogfromtext('POINT(7.45 9.05)')
);
insert into payments (id, order_id, provider, provider_ref, amount_kobo, status, idempotency_key)
values ('00000000-0000-7000-8000-000000000028', '00000000-0000-7000-8000-000000000027', 'monnify', 'mnfy-ref-cap-4', 560000, 'pending', 'KK-CAP-4');

select is((select status from capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000027'::uuid, p_provider_ref => 'mnfy-ref-cap-4', p_idempotency_key => 'KK-CAP-4',
  p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-4","paymentReference":"KK-CAP-4","amountPaid":5600.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
)), 'cancelled_by_customer', 'late verified payment leaves a cancelled order cancelled');
select is((select status from payments where id = '00000000-0000-7000-8000-000000000028'), 'pending', 'late cancelled-order payment stays pending for reconciliation');
select is((select (meta ->> 'payment_reconciliation_required')::boolean from order_events where order_id = '00000000-0000-7000-8000-000000000027' order by at desc limit 1), true, 'late payment is explicitly flagged for reconciliation');
select is((select count(*)::int from ledger_entries where order_id = '00000000-0000-7000-8000-000000000027'), 0, 'late cancelled-order payment does not touch escrow or wallet');

select capture_payment(
  p_order_id => '00000000-0000-7000-8000-000000000027'::uuid, p_provider_ref => 'mnfy-ref-cap-4', p_idempotency_key => 'KK-CAP-4',
  p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-4","paymentReference":"KK-CAP-4","amountPaid":5600.00}'::jsonb,
  p_provider => 'monnify', p_channel => 'card'
);
select is((select count(*)::int from order_events where order_id = '00000000-0000-7000-8000-000000000027' and meta ->> 'payment_reconciliation_required' = 'true'), 1, 'replayed late payment does not duplicate its reconciliation event');

-- A second, genuinely different payment (distinct provider_ref) captured
-- against the same idempotency_key â€” routine now that retryPaymentAction
-- can leave multiple live Monnify checkout sessions per order â€” must not
-- silently vanish. No second ledger pair (still no double-credit), but a
-- duplicate_capture_attempt event is recorded (this migration's second fix).
select capture_payment(
    p_order_id => '00000000-0000-7000-8000-000000000021'::uuid, p_provider_ref => 'mnfy-ref-cap-1-retry', p_idempotency_key => 'KK-CAP-1',
    p_amount_kobo => 560000, p_raw => '{"paymentStatus":"PAID","currency":"NGN","transactionReference":"mnfy-ref-cap-1-retry","paymentReference":"KK-CAP-1","amountPaid":5600.00}'::jsonb,
    p_provider => 'monnify', p_channel => 'card'
  );

select is(
  (select count(*)::int from ledger_entries le join transactions t on t.id = le.transaction_id where t.reference = 'KK-CAP-1'),
  2,
  'a same-idempotency-key capture with a DIFFERENT provider_ref still does not create a second pair of ledger entries'
);

select is(
  (select (meta ->> 'duplicate_capture_attempt')::boolean from order_events where order_id = '00000000-0000-7000-8000-000000000021' and (meta ->> 'duplicate_capture_attempt') is not null order by at desc limit 1),
  true,
  'a same-idempotency-key/different-provider_ref capture is flagged as duplicate_capture_attempt on its own order_events row, not silently absorbed'
);

-- 0086_platform_accounts_unique.sql. UNVERIFIED, NOT RUN: added while local
-- Docker was off. The 0005 unique (owner_type, owner_id, kind) treats NULL
-- owner_id as distinct, so only the 0086 partial index stops a second
-- platform escrow account.
select tests.clear_authentication();
reset role;

select is(
  (select count(*)::int from accounts where owner_type = 'platform' and owner_id is null and kind = 'escrow'),
  1,
  'exactly one platform escrow account exists after all migrations'
);

select throws_ok(
  $$insert into accounts (owner_type, owner_id, kind) values ('platform', null, 'escrow')$$,
  '23505',
  null,
  'a second platform escrow account is rejected by the owner-less unique index (0086)'
);

select * from finish();
rollback;
