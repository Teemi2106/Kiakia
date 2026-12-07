-- pgTAP coverage for 0138 scheduled settlement previews and notifications.
-- All fixtures are synthetic, rolled back, and never contact a payment provider.
begin;
select plan(36);

select ok(
  has_function_privilege('service_role', 'public.get_settlement_policy()', 'EXECUTE'),
  'the admin service role can read the settlement policy'
);

select tests.create_supabase_user('schedule_finance');
select tests.create_supabase_user('schedule_vendor_owner');
select tests.create_supabase_user('schedule_rider');
select tests.create_supabase_user('schedule_customer');

insert into user_roles (user_id, role, scope_type, scope_id) values
  (tests.get_supabase_uid('schedule_finance'), 'admin', 'platform', null),
  (tests.get_supabase_uid('schedule_finance'), 'finance', 'platform', null);
insert into vendors (id, owner_user_id, name, slug, status, commission_bps)
values ('ed000000-0000-7000-8000-000000000101', tests.get_supabase_uid('schedule_vendor_owner'), 'Schedule Test Vendor', 'schedule-test-vendor', 'active', 1500);
insert into vendor_staff (vendor_id, user_id, role)
values ('ed000000-0000-7000-8000-000000000101', tests.get_supabase_uid('schedule_vendor_owner'), 'vendor_owner');
insert into riders (user_id, is_online, kyc_status, bank_name, bank_account_name, bank_account_number)
values (tests.get_supabase_uid('schedule_rider'), false, 'approved', 'Example Bank', 'Schedule Rider', '1212121212');
insert into vendor_payout_profiles (vendor_id, bank_name, bank_account_name, bank_account_number, verification_status, verified_at)
values ('ed000000-0000-7000-8000-000000000101', 'Example Bank', 'Schedule Vendor', '3434343434', 'simulated_verified', now());
update riders set bank_verification_status = 'simulated_verified', bank_verified_at = now()
where user_id = tests.get_supabase_uid('schedule_rider');

insert into orders (id, code, customer_id, vendor_id, rider_id, status, payment_status,
  subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, rider_fee_kobo,
  delivery_address, delivery_location, delivered_at)
values
  ('ed000000-0000-7000-8000-000000000111', 'SCHEDULE-ORDER-1', tests.get_supabase_uid('schedule_customer'),
   'ed000000-0000-7000-8000-000000000101', tests.get_supabase_uid('schedule_rider'), 'delivered', 'paid',
   2000, 800, 200, 0, 3000, 800, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now()),
  ('ed000000-0000-7000-8000-000000000112', 'SCHEDULE-REFUND-1', tests.get_supabase_uid('schedule_customer'),
   'ed000000-0000-7000-8000-000000000101', null, 'cancelled_by_platform', 'refunded',
   400, 100, 0, 0, 500, 0, '{"line1":"Synthetic address"}', st_geogfromtext('POINT(7.45 9.05)'), now());

insert into accounts (owner_type, owner_id, kind) values
  ('platform', null, 'escrow'), ('platform', null, 'revenue'), ('platform', null, 'gateway'),
  ('vendor', 'ed000000-0000-7000-8000-000000000101', 'available'),
  ('rider', tests.get_supabase_uid('schedule_rider'), 'available')
on conflict (owner_type, kind) where owner_id is null do nothing;
insert into transactions (kind, reference, order_id, description) values
  ('escrow_release', 'SCHEDULE-ORDER-1-escrow', 'ed000000-0000-7000-8000-000000000111', 'synthetic released earning'),
  ('refund', 'SCHEDULE-REFUND-1-refund', 'ed000000-0000-7000-8000-000000000112', 'synthetic customer refund');
insert into ledger_entries (transaction_id, account_id, direction, amount_kobo, entry_type, order_id)
select t.id, a.id, x.direction, x.amount_kobo, x.entry_type, t.order_id
from (values
  ('SCHEDULE-ORDER-1-escrow', 'platform', null::uuid, 'escrow', 'debit', 3000::bigint, 'escrow_release'),
  ('SCHEDULE-ORDER-1-escrow', 'vendor', 'ed000000-0000-7000-8000-000000000101'::uuid, 'available', 'credit', 2000::bigint, 'escrow_release'),
  ('SCHEDULE-ORDER-1-escrow', 'rider', tests.get_supabase_uid('schedule_rider'), 'available', 'credit', 800::bigint, 'escrow_release'),
  ('SCHEDULE-ORDER-1-escrow', 'platform', null::uuid, 'revenue', 'credit', 200::bigint, 'escrow_release'),
  ('SCHEDULE-REFUND-1-refund', 'platform', null::uuid, 'escrow', 'debit', 500::bigint, 'refund'),
  ('SCHEDULE-REFUND-1-refund', 'platform', null::uuid, 'gateway', 'credit', 500::bigint, 'refund')
) as x(reference, owner_type, owner_id, kind, direction, amount_kobo, entry_type)
join transactions t on t.reference = x.reference
join accounts a on a.owner_type = x.owner_type and a.owner_id is not distinct from x.owner_id and a.kind = x.kind;

select tests.authenticate_as_service_role();
select is((select count(*)::int from settlement_schedules where not enabled and not paused), 2, 'vendor and rider schedules start disabled independently');
select is((admin_update_settlement_schedule('vendor', true, '00:00', tests.get_supabase_uid('schedule_finance'))).enabled, true, 'finance can enable vendor daily previews');
select is((select enabled from settlement_schedules where owner_type = 'rider'), false, 'enabling vendors does not enable rider previews');
select is((select timezone from settlement_schedules where owner_type = 'vendor'), 'Africa/Lagos', 'schedule timezone is fixed to Africa/Lagos');
select is(settlement_schedule_enqueue_due(now()), 1, 'due vendor schedule is enqueued for the Lagos run date');
select is(settlement_schedule_enqueue_due(now()), 0, 'repeated enqueue does not duplicate the daily run');
select is((select count(*)::int from settlement_scheduled_runs where owner_type = 'vendor'), 1, 'vendor run history has one row per run date');
select throws_ok(format($$insert into settlement_scheduled_runs (owner_type, run_date, scheduled_for) values ('vendor', (now() at time zone 'Africa/Lagos')::date, now())$$), '23505', null, 'the database prevents duplicate runs for one beneficiary type and date');
select is((admin_pause_settlement_schedule('vendor', true, tests.get_supabase_uid('schedule_finance'))).paused, true, 'finance can pause an enabled schedule');
select is((select status from settlement_scheduled_runs where owner_type = 'vendor'), 'paused', 'pausing moves queued work to a durable paused state');
select is((admin_pause_settlement_schedule('vendor', false, tests.get_supabase_uid('schedule_finance'))).paused, false, 'finance can resume a paused schedule');
select is((select status from settlement_scheduled_runs where owner_type = 'vendor'), 'queued', 'resuming restores queued history without creating a second run');
select is((admin_update_settlement_schedule('rider', true, '00:02', tests.get_supabase_uid('schedule_finance'))).enabled, true, 'rider can have an independent schedule');
select is((select scheduled_time from settlement_schedules where owner_type = 'vendor') <> (select scheduled_time from settlement_schedules where owner_type = 'rider'), true, 'vendor and rider schedule times remain separate');
select admin_update_settlement_schedule('rider', true, '00:00', tests.get_supabase_uid('schedule_finance'));
select is((settlement_schedule_tick()->>'claimed')::int, 2, 'the worker claims one due run per beneficiary type');
select is((settlement_schedule_tick()->>'processed')::int, 2, 'the next worker tick processes durable claims');
select is((select count(*)::int from settlement_scheduled_runs where status = 'succeeded'), 2, 'both scheduled execution histories complete');
select is((select count(*)::int from simulated_settlements where run_date = (now() at time zone 'Africa/Lagos')::date), 2, 'the worker creates one consolidated preview per beneficiary');
select is((select amount_kobo from simulated_settlements where owner_type = 'vendor' and owner_id = 'ed000000-0000-7000-8000-000000000101'), 2000::bigint, 'vendor settlement uses the vendor earnings allocation only');
select is((select amount_kobo from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('schedule_rider')), 800::bigint, 'rider settlement uses the rider earnings allocation only');
select is((select count(*)::int from settlement_items si join ledger_entries le on le.id = si.source_ledger_entry_id where le.order_id = 'ed000000-0000-7000-8000-000000000112'), 0, 'refund ledger entries are never allocated as vendor or rider earnings');
select is((select count(*)::int from notifications where settlement_id is not null and simulation_only), 1, 'vendor scheduled status creates one deduplicated simulation notification');
select is((select count(*)::int from rider_notifications where settlement_id is not null and simulation_only), 1, 'rider scheduled status creates one deduplicated simulation notification');
select is((select bool_and(position('no money was sent' in body) > 0) from notifications where settlement_id is not null), true, 'vendor notification clearly says that no money was sent');
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('schedule_rider')), 'processing', 'synthetic processing', tests.get_supabase_uid('schedule_finance'));
select is((select count(*)::int from rider_notifications where settlement_status = 'processing' and simulation_only), 1, 'processing status reaches the rider notification feed');
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('schedule_rider')), 'succeeded', 'synthetic success', tests.get_supabase_uid('schedule_finance'));
select is((select count(*)::int from rider_notifications where settlement_status = 'succeeded' and simulation_only), 1, 'successful status is recorded in the rider notification feed');
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'rider' and owner_id = tests.get_supabase_uid('schedule_rider')), 'reversed', 'synthetic reversal', tests.get_supabase_uid('schedule_finance'));
select is((select count(*)::int from rider_notifications where settlement_status = 'reversed' and simulation_only), 1, 'reversed status is recorded in the rider notification feed');
select admin_transition_simulated_settlement((select id from simulated_settlements where owner_type = 'vendor' and owner_id = 'ed000000-0000-7000-8000-000000000101'), 'failed', 'synthetic failure', tests.get_supabase_uid('schedule_finance'));
select is((select count(*)::int from notifications where settlement_status = 'failed' and simulation_only), 1, 'failed status is recorded in the vendor notification feed');
select is((select count(*)::int from ledger_entries where entry_type = 'payout'), 0, 'worker and lifecycle statuses never write payout ledger entries');
select is(jsonb_array_length(admin_settlement_reconciliation_report()->'allocation_mismatches'), 0, 'reconciliation reports no allocation mismatches');
select is(jsonb_array_length(admin_settlement_reconciliation_report()->'beneficiary_balance_mismatches'), 0, 'reconciliation reports no beneficiary balance shortfalls');
select is((select count(*)::int from settlement_scheduled_run_events where event_type in ('enqueued', 'claimed', 'started', 'completed')), 8, 'schedule execution history retains each queue, claim, start and completion event');

-- Simulate a worker process dying after its claim committed but before its
-- processing transaction completed. A later tick must recover and retry it.
update settlement_scheduled_runs set status = 'claimed', claim_expires_at = now() - interval '11 minutes', attempt_count = 1
where owner_type = 'vendor' and run_date = (now() at time zone 'Africa/Lagos')::date;
select settlement_schedule_tick();
select is((select count(*)::int from settlement_scheduled_run_events where event_type = 'interrupted'), 1, 'expired worker claim is recorded and requeued for recovery');
select settlement_schedule_tick();
select is((select count(*)::int from simulated_settlements where run_date = (now() at time zone 'Africa/Lagos')::date), 2, 'recovery does not create a duplicate beneficiary settlement');
select is((select count(*)::int from settlement_items where order_id = 'ed000000-0000-7000-8000-000000000111'), 2, 'recovery does not allocate either earning twice');

select * from finish();
rollback;
