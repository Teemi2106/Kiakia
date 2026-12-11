-- pgTAP: a vendor's entered price is preserved and the customer funds commission.
begin;
select plan(7);

select is(customer_price_kobo(500000, 500), 525000::bigint,
  'a 5% commission changes a 5000-naira customer price to 5250');
select is(customer_price_kobo(1, 5000), 2::bigint,
  'customer prices round half-up to whole kobo');

select tests.create_supabase_user('commission_customer');
select tests.create_supabase_user('commission_vendor');
select tests.create_supabase_user('commission_rider');

insert into vendors (id, owner_user_id, name, slug, status, commission_bps)
values ('cc000000-0000-7000-8000-000000000001', tests.get_supabase_uid('commission_vendor'),
  'Commission Vendor', 'commission-vendor-test', 'active', 500);
insert into menu_items (id, vendor_id, name, price_kobo, is_available)
values ('cc000000-0000-7000-8000-000000000004',
  'cc000000-0000-7000-8000-000000000001', 'Test Food', 500000, true);
select tests.authenticate_as('commission_customer');
select is((select price_kobo from get_customer_menu_prices(
  array['cc000000-0000-7000-8000-000000000004']::uuid[])), 525000::bigint,
  'authenticated customers see the marked-up menu price');
select tests.authenticate_as_service_role();
insert into riders (user_id, is_online)
values (tests.get_supabase_uid('commission_rider'), true);

insert into orders (
  id, customer_id, vendor_id, rider_id, status, payment_status,
  subtotal_kobo, vendor_subtotal_kobo, delivery_fee_kobo, service_fee_kobo,
  discount_kobo, total_kobo, rider_fee_kobo, delivery_address,
  delivery_location, arrived_at
) values (
  'cc000000-0000-7000-8000-000000000002', tests.get_supabase_uid('commission_customer'),
  'cc000000-0000-7000-8000-000000000001', tests.get_supabase_uid('commission_rider'),
  'arrived', 'paid', 525000, 500000, 0, 0, 0, 525000, 0,
  '{"line1":"1 Test Street"}'::jsonb, st_geogfromtext('POINT(7.45 9.05)'),
  now() - interval '10 minutes'
);
insert into order_delivery_codes (order_id, code)
values ('cc000000-0000-7000-8000-000000000002', '4321');

insert into transactions (id, kind, reference, order_id, description)
values ('cc000000-0000-7000-8000-000000000003', 'payment_capture',
  'KK-COMMISSION-TEST', 'cc000000-0000-7000-8000-000000000002', 'Test capture');
insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
select 'cc000000-0000-7000-8000-000000000003', a.id, 'debit', 525000,
  'payment_capture', 'cc000000-0000-7000-8000-000000000002'
from accounts a where a.owner_type = 'platform' and a.owner_id is null and a.kind = 'gateway';
insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
select 'cc000000-0000-7000-8000-000000000003', a.id, 'credit', 525000,
  'payment_capture', 'cc000000-0000-7000-8000-000000000002'
from accounts a where a.owner_type = 'platform' and a.owner_id is null and a.kind = 'escrow';

select tests.authenticate_as('commission_rider');
select ok((select r.code_matched from verify_delivery_and_release_escrow(
  'cc000000-0000-7000-8000-000000000002'::uuid, '4321') r),
  'delivery releases the customer-funded escrow');

select tests.authenticate_as_service_role();
select is((select coalesce(sum(le.amount_kobo), 0)::bigint
  from ledger_entries le join accounts a on a.id = le.account_id
  where le.order_id = 'cc000000-0000-7000-8000-000000000002'
    and le.entry_type = 'escrow_release' and le.direction = 'credit'
    and a.owner_type = 'vendor'), 500000::bigint,
  'the vendor receives the full entered price');
select is((select coalesce(sum(le.amount_kobo), 0)::bigint
  from ledger_entries le join accounts a on a.id = le.account_id
  where le.order_id = 'cc000000-0000-7000-8000-000000000002'
    and le.entry_type = 'escrow_release' and le.direction = 'credit'
    and a.owner_type = 'platform' and a.kind = 'revenue'), 25000::bigint,
  'the platform receives the added commission');
select is((select coalesce(sum(case when direction = 'credit' then amount_kobo else -amount_kobo end), 0)::bigint
  from ledger_entries where order_id = 'cc000000-0000-7000-8000-000000000002'
    and entry_type = 'escrow_release'), 0::bigint,
  'the escrow release balances');

select * from finish();
rollback;
