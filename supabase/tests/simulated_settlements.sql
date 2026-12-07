-- pgTAP coverage for 0137_simulated_settlements.sql.
-- All amounts below are synthetic. This test verifies the simulation does not
-- post any settlement to transactions or ledger_entries.

begin;
select plan(35);

select tests.create_supabase_user('settlement_finance');
select tests.create_supabase_user('settlement_rider_1');
select tests.create_supabase_user('settlement_rider_2');
select tests.create_supabase_user('settlement_rider_3');
select tests.create_supabase_user('settlement_vendor_owner');
select tests.create_supabase_user('settlement_vendor_two_owner');
select tests.create_supabase_user('settlement_other_rider');

insert into user_roles (user_id, role, scope_type, scope_id) values
  (tests.get_supabase_uid('settlement_finance'), 'admin', 'platform', null),
  (tests.get_supabase_uid('settlement_finance'), 'finance', 'platform', null);

insert into vendors (id, owner_user_id, name, slug, status, commission_bps)
values
  ('ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_vendor_owner'), 'Settlement Test Vendor', 'settlement-test-vendor', 'active', 1500),
  ('ed000000-0000-7000-8000-000000000002', tests.get_supabase_uid('settlement_vendor_two_owner'), 'Settlement Test Vendor Two', 'settlement-test-vendor-two', 'active', 1500);
insert into vendor_staff (vendor_id, user_id, role)
values
  ('ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_vendor_owner'), 'vendor_owner'),
  ('ed000000-0000-7000-8000-000000000002', tests.get_supabase_uid('settlement_vendor_two_owner'), 'vendor_owner');

insert into riders (user_id, is_online, kyc_status, bank_name, bank_account_name, bank_account_number)
values
  (tests.get_supabase_uid('settlement_rider_1'), false, 'approved', null, null, null),
  (tests.get_supabase_uid('settlement_rider_2'), false, 'approved', null, null, null),
  (tests.get_supabase_uid('settlement_rider_3'), false, 'approved', null, null, null),
  (tests.get_supabase_uid('settlement_other_rider'), false, 'approved', null, null, null);

insert into orders (id, code, customer_id, vendor_id, rider_id, status, payment_status,
  subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, rider_fee_kobo,
  delivery_address, delivery_location, delivered_at)
values
  ('ed000000-0000-7000-8000-000000000011', 'SETTLE-ORDER-11', tests.get_supabase_uid('settlement_other_rider'), 'ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_rider_1'), 'delivered', 'paid', 5000, 1000, 500, 0, 6500, 1000, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now()),
  ('ed000000-0000-7000-8000-000000000012', 'SETTLE-ORDER-12', tests.get_supabase_uid('settlement_other_rider'), 'ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_rider_1'), 'delivered', 'paid', 4000, 1500, 500, 0, 6000, 1500, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now()),
  ('ed000000-0000-7000-8000-000000000013', 'SETTLE-ORDER-13', tests.get_supabase_uid('settlement_other_rider'), 'ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_rider_2'), 'delivered', 'paid', 3000, 1200, 300, 0, 4500, 1200, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now()),
  ('ed000000-0000-7000-8000-000000000014', 'SETTLE-ORDER-14', tests.get_supabase_uid('settlement_other_rider'), 'ed000000-0000-7000-8000-000000000001', tests.get_supabase_uid('settlement_rider_3'), 'delivered', 'paid', 2000, 1000, 300, 0, 3300, 1000, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now()),
  ('ed000000-0000-7000-8000-000000000015', 'SETTLE-ORDER-15', tests.get_supabase_uid('settlement_other_rider'), 'ed000000-0000-7000-8000-000000000002', tests.get_supabase_uid('settlement_rider_2'), 'delivered', 'paid', 2000, 1000, 300, 0, 3300, 700, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now());

insert into accounts (owner_type, owner_id, kind) values
  ('vendor', 'ed000000-0000-7000-8000-000000000001', 'available'),
  ('vendor', 'ed000000-0000-7000-8000-000000000002', 'available'),
  ('rider', tests.get_supabase_uid('settlement_rider_1'), 'available'),
  ('rider', tests.get_supabase_uid('settlement_rider_2'), 'available'),
  ('rider', tests.get_supabase_uid('settlement_rider_3'), 'available');

insert into transactions (kind, reference, order_id, description) values
  ('escrow_release', 'SETTLE-ORDER-11-escrow', 'ed000000-0000-7000-8000-000000000011', 'synthetic settlement test'),
  ('escrow_release', 'SETTLE-ORDER-12-escrow', 'ed000000-0000-7000-8000-000000000012', 'synthetic settlement test'),
  ('escrow_release', 'SETTLE-ORDER-13-escrow', 'ed000000-0000-7000-8000-000000000013', 'synthetic settlement test'),
  ('escrow_release', 'SETTLE-ORDER-14-escrow', 'ed000000-0000-7000-8000-000000000014', 'synthetic settlement test'),
  ('escrow_release', 'SETTLE-ORDER-15-escrow', 'ed000000-0000-7000-8000-000000000015', 'synthetic settlement test');

insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
select t.id, a.id, x.direction, x.amount_kobo, 'escrow_release', t.order_id
from (values
  ('SETTLE-ORDER-11-escrow', 'platform', null::uuid, 'escrow', 'debit', 6500::bigint),
  ('SETTLE-ORDER-11-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000001'::uuid, 'available', 'credit', 5000::bigint),
  ('SETTLE-ORDER-11-escrow', 'rider', tests.get_supabase_uid('settlement_rider_1'), 'available', 'credit', 1000::bigint),
  ('SETTLE-ORDER-11-escrow', 'platform', null::uuid, 'revenue', 'credit', 500::bigint),
  ('SETTLE-ORDER-12-escrow', 'platform', null::uuid, 'escrow', 'debit', 6000::bigint),
  ('SETTLE-ORDER-12-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000001'::uuid, 'available', 'credit', 4000::bigint),
  ('SETTLE-ORDER-12-escrow', 'rider', tests.get_supabase_uid('settlement_rider_1'), 'available', 'credit', 1500::bigint),
  ('SETTLE-ORDER-12-escrow', 'platform', null::uuid, 'revenue', 'credit', 500::bigint),
  ('SETTLE-ORDER-13-escrow', 'platform', null::uuid, 'escrow', 'debit', 4500::bigint),
  ('SETTLE-ORDER-13-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000001'::uuid, 'available', 'credit', 3000::bigint),
  ('SETTLE-ORDER-13-escrow', 'rider', tests.get_supabase_uid('settlement_rider_2'), 'available', 'credit', 1200::bigint),
  ('SETTLE-ORDER-13-escrow', 'platform', null::uuid, 'revenue', 'credit', 300::bigint),
  ('SETTLE-ORDER-14-escrow', 'platform', null::uuid, 'escrow', 'debit', 3300::bigint),
  ('SETTLE-ORDER-14-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000001'::uuid, 'available', 'credit', 2000::bigint),
  ('SETTLE-ORDER-14-escrow', 'rider', tests.get_supabase_uid('settlement_rider_3'), 'available', 'credit', 1000::bigint),
  ('SETTLE-ORDER-14-escrow', 'platform', null::uuid, 'revenue', 'credit', 300::bigint),
  ('SETTLE-ORDER-15-escrow', 'platform', null::uuid, 'escrow', 'debit', 3300::bigint),
  ('SETTLE-ORDER-15-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000002'::uuid, 'available', 'credit', 1700::bigint),
  ('SETTLE-ORDER-15-escrow', 'rider', tests.get_supabase_uid('settlement_rider_2'), 'available', 'credit', 700::bigint),
  ('SETTLE-ORDER-15-escrow', 'platform', null::uuid, 'revenue', 'credit', 900::bigint)
) as x(reference, owner_type, owner_id, kind, direction, amount_kobo)
join transactions t on t.reference = x.reference
join accounts a on a.owner_type = x.owner_type and a.owner_id is not distinct from x.owner_id and a.kind = x.kind;

-- Rider 3 has already received a synthetic manual payout of 200 kobo, leaving
-- less available than the source earnings. The preview must flag this instead
-- of allocating an amount that no longer matches the available ledger balance.
insert into transactions (kind, reference, description) values ('payout', 'SETTLE-MANUAL-3', 'synthetic prior manual payout');
insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type)
select t.id, a.id, x.direction, 200, 'payout'
from transactions t cross join lateral (values ('debit'), ('credit')) as x(direction)
join accounts a on (x.direction = 'debit' and a.owner_type = 'rider' and a.owner_id = tests.get_supabase_uid('settlement_rider_3') and a.kind = 'available')
  or (x.direction = 'credit' and a.owner_type = 'platform' and a.owner_id is null and a.kind = 'gateway')
where t.reference = 'SETTLE-MANUAL-3';

-- Save and change rider 1's destination; only a masked audit record is kept.
set local role authenticated;
select set_config('request.jwt.claim.sub', tests.get_supabase_uid('settlement_rider_1')::text, true);
select update_rider_bank_details('Demo Bank', 'Synthetic Rider One', '1111222233');
select update_rider_bank_details('Sandbox Trust', 'Synthetic Rider One', '3333444455');
select is(get_my_payout_profile('rider')->>'masked_account_number', '•••• 4455', 'rider profile returns only a masked account number');
select throws_ok($$select update_rider_bank_details('Demo Bank', 'Synthetic Rider One', '123')$$, '23514', null, 'invalid account number is rejected');
select simulate_my_payout_account_verification('rider');
select is((select today_kobo from get_rider_earnings_periods()), 2500::bigint, 'rider period earnings come from released ledger credits');
reset role;
select is((select count(*)::int from payout_profile_history where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1') and old_account_last4 = '2233' and new_account_last4 = '4455'), 1, 'account history records old and new last four digits only');

-- Vendor staff use their own membership and the private payout profile RPC.
set local role authenticated;
select set_config('request.jwt.claim.sub', tests.get_supabase_uid('settlement_vendor_owner')::text, true);
select update_vendor_payout_profile('Demo Bank', 'Synthetic Vendor', '5555666677');
select is(get_my_payout_profile('vendor')->>'masked_account_number', '•••• 6677', 'vendor profile returns a masked account number');
select simulate_my_payout_account_verification('vendor');
select is((select today_kobo from get_vendor_earnings_periods()), 14000::bigint, 'vendor period earnings use ledger credits and existing commission allocation');
reset role;

-- Rider 2 adds a synthetic destination but does not run the mock verification.
set local role authenticated;
select set_config('request.jwt.claim.sub', tests.get_supabase_uid('settlement_rider_2')::text, true);
select update_rider_bank_details('Example Bank', 'Synthetic Rider Two', '8888999900');
select is((select bank_verification_status from riders where user_id = tests.get_supabase_uid('settlement_rider_2')), 'requires_reverification', 'a changed destination requires reverification');
select is(has_table_privilege('authenticated', 'simulated_settlements', 'SELECT'), false, 'riders cannot read settlement tables directly');
reset role;

-- A frequency change is audited and applied to the next preview date.
select tests.authenticate_as_service_role();
select is((admin_update_settlement_policy('weekly', 5::smallint, 15::smallint, '09:00'::time, tests.get_supabase_uid('settlement_finance'))).frequency, 'weekly', 'finance can configure weekly previews');
select is((select count(*)::int from admin_audit_log where action = 'settlement.policy.update'), 1, 'policy changes are audited');
select throws_ok(format($$select admin_update_settlement_policy('daily', 1::smallint, 1::smallint, '09:00'::time, %L::uuid)$$, tests.get_supabase_uid('settlement_other_rider')), 'P0001', null, 'a nonfinance account cannot change the settlement policy');

select is((select count(*)::int from transactions where reference like 'SETTLE-ORDER-%-escrow'), 5, 'five source escrow transactions exist before preview');
select is((admin_create_simulated_settlements('2031-01-06', tests.get_supabase_uid('settlement_finance'))->>'created')::int, 5, 'preview creates one consolidated record per beneficiary');
select is((select count(*)::int from simulated_settlements where run_date = '2031-01-06'), 5, 'preview is keyed by beneficiary and run date');
select is((select amount_kobo from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 2500::bigint, 'multiple deliveries consolidate to the rider');
select is((select status from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 'scheduled', 'simulated-verified beneficiary is scheduled');
select is((select status from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_2')), 'under_review', 'unverified beneficiary is held for review');
select is((select status from simulated_settlements where owner_type = 'vendor' and owner_id = 'ed000000-0000-7000-8000-000000000002'), 'under_review', 'an unverified second vendor is held for review');
select is((select review_reason from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_3')), 'available_balance_below_unallocated_earnings', 'ledger mismatch creates a reconciliation exception');
select is((select scheduled_for::date from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), '2031-01-10'::date, 'weekly settlement preview uses configured weekday');
select is((select count(*)::int from settlement_items where settlement_id = (select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1'))), 2, 'both of the rider''s order earnings are allocated exactly once');
select is((select count(*)::int from settlement_items where settlement_id = (select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_3'))), 0, 'reconciliation exception does not allocate earnings');
set local role authenticated;
select set_config('request.jwt.claim.sub', tests.get_supabase_uid('settlement_rider_1')::text, true);
select is((select count(*)::int from get_my_simulated_settlements('rider')), 1, 'rider settlement history is scoped to the authenticated rider');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', tests.get_supabase_uid('settlement_vendor_owner')::text, true);
select is((select count(*)::int from get_my_simulated_settlements('vendor')), 1, 'vendor settlement history cannot read another vendor');
reset role;
select is((admin_create_simulated_settlements('2031-01-06', tests.get_supabase_uid('settlement_finance'))->>'created')::int, 0, 'replayed preview is idempotent');
select is((select count(*)::int from transactions where reference like 'SETTLE-ORDER-%-escrow'), 5, 'simulation never creates or changes real financial transactions');
select throws_ok(format($$insert into settlement_items (settlement_id, source_ledger_entry_id, order_id, amount_kobo)
  select (select id from simulated_settlements where owner_type = 'rider' and owner_id = %L::uuid), source_ledger_entry_id, order_id, amount_kobo
  from settlement_items where settlement_id = (select id from simulated_settlements where owner_type = 'rider' and owner_id = %L::uuid) limit 1$$,
  tests.get_supabase_uid('settlement_rider_1'), tests.get_supabase_uid('settlement_rider_1')), '23505', null, 'a source ledger earning cannot be allocated twice');
select is((admin_log_settlement_export(tests.get_supabase_uid('settlement_finance'), '{"from":"2031-01-01","to":"2031-01-31","status":"failed","owner_type":"rider"}'::jsonb) is not null), true, 'finance exports receive an audit id before CSV output');
select is((select count(*)::int from admin_audit_log where action = 'export.settlement_simulations'), 1, 'settlement exports are recorded in the admin audit log');

-- The lifecycle only changes simulation rows and appends immutable events.
select throws_ok(format($$select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = %L::uuid), 'failed', null, %L::uuid)$$,
  tests.get_supabase_uid('settlement_rider_1'), tests.get_supabase_uid('settlement_finance')), '23514', null, 'failed simulation requires an audit reason');
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 'processing', 'synthetic processing', tests.get_supabase_uid('settlement_finance'));
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 'succeeded', 'synthetic success', tests.get_supabase_uid('settlement_finance'));
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 'reversed', 'synthetic reversal', tests.get_supabase_uid('settlement_finance'));
select is((select status from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1')), 'reversed', 'simulated reversal remains a settlement state');
select is((select count(*)::int from settlement_events where settlement_id = (select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1'))), 4, 'each state transition is retained in append-only history');
select throws_ok($$update settlement_items set amount_kobo = 1$$, '55000', null, 'settlement allocations cannot be edited after creation');
select is((select count(*)::int from ledger_entries where entry_type = 'payout' and account_id in (select id from accounts where owner_type = 'rider' and owner_id = tests.get_supabase_uid('settlement_rider_1'))), 0, 'simulated success and reversal do not debit the rider ledger');
select is(has_table_privilege('authenticated', 'vendor_payout_profiles', 'SELECT'), false, 'vendor bank accounts are never directly readable by other authenticated users');

select * from finish();
rollback;
