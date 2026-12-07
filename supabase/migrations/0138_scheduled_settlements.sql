-- Daily settlement previews with durable scheduling, retries and audit history.
-- This worker only reads released earnings and writes simulation records. It
-- never calls Monnify or writes transactions/ledger_entries.

create table settlement_schedules (
  owner_type text primary key check (owner_type in ('vendor', 'rider')),
  enabled boolean not null default false,
  paused boolean not null default false,
  scheduled_time time not null default '09:00',
  timezone text not null default 'Africa/Lagos' check (timezone = 'Africa/Lagos'),
  active_from_date date not null default (now() at time zone 'Africa/Lagos')::date,
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now(),
  constraint settlement_schedule_pause_requires_enabled check (not paused or enabled)
);
insert into settlement_schedules (owner_type) values ('vendor'), ('rider') on conflict do nothing;
alter table settlement_schedules enable row level security;
revoke all on settlement_schedules from public, anon, authenticated;
grant all on settlement_schedules to service_role;

create table settlement_scheduled_runs (
  id uuid primary key default uuid_generate_v7(),
  owner_type text not null check (owner_type in ('vendor', 'rider')),
  run_date date not null,
  scheduled_for timestamptz not null,
  status text not null default 'queued'
    check (status in ('queued', 'claimed', 'running', 'paused', 'succeeded', 'needs_attention', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  claim_expires_at timestamptz,
  created_count integer not null default 0 check (created_count >= 0),
  exception_count integer not null default 0 check (exception_count >= 0),
  amount_kobo bigint not null default 0 check (amount_kobo >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (owner_type, run_date)
);
create index settlement_scheduled_runs_due_idx on settlement_scheduled_runs (scheduled_for, run_date)
  where status in ('queued', 'claimed');
create index settlement_scheduled_runs_history_idx on settlement_scheduled_runs (created_at desc);

create table settlement_scheduled_run_events (
  id uuid primary key default uuid_generate_v7(),
  run_id uuid not null references settlement_scheduled_runs(id) on delete restrict,
  previous_status text,
  new_status text not null,
  event_type text not null check (event_type in ('enqueued', 'claimed', 'started', 'completed', 'interrupted', 'paused', 'resumed', 'failed')),
  attempt integer not null default 0,
  detail jsonb not null default '{}'::jsonb,
  actor_id uuid,
  created_at timestamptz not null default now()
);
create index settlement_scheduled_run_events_history_idx on settlement_scheduled_run_events (run_id, created_at desc);
alter table settlement_scheduled_run_events enable row level security;
alter table settlement_scheduled_runs enable row level security;
revoke all on settlement_scheduled_run_events, settlement_scheduled_runs from public, anon, authenticated;
grant all on settlement_scheduled_run_events, settlement_scheduled_runs to service_role;
create trigger settlement_scheduled_run_events_immutable
  before update or delete on settlement_scheduled_run_events
  for each row execute function reject_financial_history_mutation();

create function _create_simulated_settlements_for_owner_type(
  p_run_date date, p_actor_id uuid, p_owner_type text, p_scheduled_for timestamptz
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_account record;
  v_balance bigint;
  v_unallocated bigint;
  v_period_start date;
  v_period_end date;
  v_profile_status text;
  v_status text;
  v_reason text;
  v_settlement_id uuid;
  v_created integer := 0;
  v_review integer := 0;
  v_total bigint := 0;
  v_items integer;
begin
  perform _assert_admin_actor('_create_simulated_settlements_for_owner_type', p_actor_id, 'finance');
  if p_run_date is null or p_owner_type not in ('vendor', 'rider') or p_scheduled_for is null then
    raise exception 'a valid run date, owner type and schedule time are required' using errcode = '23514';
  end if;
  for v_account in
    select a.id as account_id, a.owner_type, a.owner_id from accounts a
    where a.owner_type = p_owner_type and a.kind = 'available'
    order by a.owner_id for update of a
  loop
    if exists (select 1 from simulated_settlements s where s.owner_type = v_account.owner_type
      and s.owner_id = v_account.owner_id and s.run_date = p_run_date) then continue; end if;
    select coalesce(sum(case when le.direction = 'credit' then le.amount_kobo else -le.amount_kobo end), 0)::bigint
      into v_balance from ledger_entries le where le.account_id = v_account.account_id;
    select coalesce(sum(le.amount_kobo), 0)::bigint into v_unallocated from ledger_entries le
      where le.account_id = v_account.account_id and le.direction = 'credit'
        and le.entry_type = 'escrow_release' and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);
    if v_unallocated <= 0 then continue; end if;
    select min((le.created_at at time zone 'Africa/Lagos')::date), max((le.created_at at time zone 'Africa/Lagos')::date)
      into v_period_start, v_period_end from ledger_entries le
      where le.account_id = v_account.account_id and le.direction = 'credit'
        and le.entry_type = 'escrow_release' and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);
    if v_account.owner_type = 'vendor' then
      select vp.verification_status into v_profile_status from vendor_payout_profiles vp where vp.vendor_id = v_account.owner_id;
    else
      select r.bank_verification_status into v_profile_status from riders r where r.user_id = v_account.owner_id;
    end if;
    v_status := case when v_profile_status = 'simulated_verified' then 'scheduled' else 'under_review' end;
    v_reason := case when v_status = 'under_review' then 'beneficiary_account_requires_simulated_verification' else null end;
    v_settlement_id := uuid_generate_v7();
    if v_balance < v_unallocated then
      v_status := 'under_review';
      v_reason := 'available_balance_below_unallocated_earnings';
      insert into simulated_settlements (id, owner_type, owner_id, run_date, period_start, period_end,
        amount_kobo, status, scheduled_for, review_reason, created_by)
      values (v_settlement_id, v_account.owner_type, v_account.owner_id, p_run_date,
        coalesce(v_period_start, p_run_date), coalesce(v_period_end, p_run_date), 0, v_status, p_scheduled_for, v_reason, p_actor_id);
    else
      insert into simulated_settlements (id, owner_type, owner_id, run_date, period_start, period_end,
        amount_kobo, status, scheduled_for, review_reason, created_by)
      values (v_settlement_id, v_account.owner_type, v_account.owner_id, p_run_date,
        coalesce(v_period_start, p_run_date), coalesce(v_period_end, p_run_date), v_unallocated, v_status, p_scheduled_for, v_reason, p_actor_id);
      insert into settlement_items (settlement_id, source_ledger_entry_id, order_id, amount_kobo)
      select v_settlement_id, le.id, le.order_id, le.amount_kobo from ledger_entries le
        where le.account_id = v_account.account_id and le.direction = 'credit'
          and le.entry_type = 'escrow_release' and le.order_id is not null
          and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);
      get diagnostics v_items = row_count;
      if v_items = 0 then raise exception 'no allocatable earnings for account %', v_account.account_id using errcode = '23514'; end if;
      v_total := v_total + v_unallocated;
    end if;
    insert into settlement_events (settlement_id, previous_status, new_status, reason, actor_id)
      values (v_settlement_id, null, v_status, coalesce(v_reason, 'scheduled simulated preview created'), p_actor_id);
    v_created := v_created + 1;
    if v_status = 'under_review' then v_review := v_review + 1; end if;
  end loop;
  return jsonb_build_object('created', v_created, 'under_review', v_review, 'exceptions', v_review,
    'amount_kobo', v_total, 'simulated_only', true);
end;
$$;
revoke all on function _create_simulated_settlements_for_owner_type(date, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function _create_simulated_settlements_for_owner_type(date, uuid, text, timestamptz) to service_role;

create function admin_update_settlement_schedule(
  p_owner_type text, p_enabled boolean, p_scheduled_time time, p_actor_id uuid
)
returns settlement_schedules language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_schedule settlement_schedules; v_run settlement_scheduled_runs;
begin
  perform _assert_admin_actor('admin_update_settlement_schedule', p_actor_id, 'finance');
  if p_owner_type is null or p_owner_type not in ('vendor', 'rider') or p_enabled is null or p_scheduled_time is null then
    raise exception 'invalid settlement schedule' using errcode = '23514';
  end if;
  insert into settlement_schedules(owner_type, enabled, paused, scheduled_time, active_from_date, updated_by, updated_at)
  values (p_owner_type, p_enabled, false, p_scheduled_time, (now() at time zone 'Africa/Lagos')::date, p_actor_id, now())
  on conflict (owner_type) do update set enabled = excluded.enabled, paused = false,
    scheduled_time = excluded.scheduled_time,
    active_from_date = case when excluded.enabled then (now() at time zone 'Africa/Lagos')::date else settlement_schedules.active_from_date end,
    updated_by = p_actor_id, updated_at = now()
  returning * into v_schedule;
  if p_enabled then
    for v_run in update settlement_scheduled_runs set status = 'queued'
      where owner_type = p_owner_type and status = 'paused' returning * loop
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, actor_id)
      values (v_run.id, 'paused', 'queued', 'resumed', v_run.attempt_count, p_actor_id);
    end loop;
  else
    for v_run in update settlement_scheduled_runs set status = 'paused', claim_expires_at = null
      where owner_type = p_owner_type and status in ('queued', 'claimed') returning * loop
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, actor_id)
      values (v_run.id, 'queued/claimed', 'paused', 'paused', v_run.attempt_count, p_actor_id);
    end loop;
  end if;
  perform _write_admin_audit(p_actor_id, 'settlement.schedule.update', 'settlement_schedule', uuid_generate_v7(), p_owner_type,
    jsonb_build_object('owner_type', p_owner_type, 'enabled', v_schedule.enabled, 'scheduled_time', v_schedule.scheduled_time, 'timezone', v_schedule.timezone));
  return v_schedule;
end;
$$;

create function admin_pause_settlement_schedule(p_owner_type text, p_paused boolean, p_actor_id uuid)
returns settlement_schedules language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_schedule settlement_schedules; v_run settlement_scheduled_runs;
begin
  perform _assert_admin_actor('admin_pause_settlement_schedule', p_actor_id, 'finance');
  if p_owner_type is null or p_owner_type not in ('vendor', 'rider') or p_paused is null then
    raise exception 'invalid schedule control' using errcode = '23514';
  end if;
  update settlement_schedules set paused = p_paused,
    active_from_date = case when not p_paused then (now() at time zone 'Africa/Lagos')::date else active_from_date end,
    updated_by = p_actor_id, updated_at = now()
    where owner_type = p_owner_type and enabled returning * into v_schedule;
  if not found then raise exception 'schedule must be enabled before it can be paused or resumed' using errcode = '23514'; end if;
  if p_paused then
    for v_run in update settlement_scheduled_runs set status = 'paused', claim_expires_at = null
      where owner_type = p_owner_type and status in ('queued', 'claimed') returning * loop
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, actor_id)
      values (v_run.id, 'queued/claimed', 'paused', 'paused', v_run.attempt_count, p_actor_id);
    end loop;
  else
    for v_run in update settlement_scheduled_runs set status = 'queued'
      where owner_type = p_owner_type and status = 'paused' returning * loop
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, actor_id)
      values (v_run.id, 'paused', 'queued', 'resumed', v_run.attempt_count, p_actor_id);
    end loop;
  end if;
  perform _write_admin_audit(p_actor_id, case when p_paused then 'settlement.schedule.pause' else 'settlement.schedule.resume' end,
    'settlement_schedule', uuid_generate_v7(), p_owner_type, jsonb_build_object('owner_type', p_owner_type, 'paused', p_paused));
  return v_schedule;
end;
$$;
revoke all on function admin_update_settlement_schedule(text, boolean, time, uuid) from public, anon, authenticated;
revoke all on function admin_pause_settlement_schedule(text, boolean, uuid) from public, anon, authenticated;
grant execute on function admin_update_settlement_schedule(text, boolean, time, uuid) to service_role;
grant execute on function admin_pause_settlement_schedule(text, boolean, uuid) to service_role;

create function get_my_settlement_schedule(p_owner_type text)
returns table (scheduled_time time, timezone text, enabled boolean, paused boolean)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_vendor_id uuid;
begin
  if auth.uid() is null then raise exception 'settlement schedule: no authenticated caller' using errcode = '42501'; end if;
  if p_owner_type = 'rider' then
    if not exists (select 1 from riders r where r.user_id = auth.uid()) then
      raise exception 'settlement schedule: rider access required' using errcode = '42501';
    end if;
  elsif p_owner_type = 'vendor' then
    v_vendor_id := _vendor_payout_scope(auth.uid(), false);
  else
    raise exception 'settlement schedule: invalid beneficiary type' using errcode = '22023';
  end if;
  return query select s.scheduled_time, s.timezone, s.enabled, s.paused
    from settlement_schedules s where s.owner_type = p_owner_type;
end;
$$;
revoke all on function get_my_settlement_schedule(text) from public, anon;
grant execute on function get_my_settlement_schedule(text) to authenticated;

create function settlement_schedule_enqueue_due(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_schedule record; v_date date; v_end date; v_inserted integer := 0; v_count integer;
begin
  for v_schedule in select * from settlement_schedules where enabled and not paused order by owner_type loop
    v_end := (p_now at time zone 'Africa/Lagos')::date;
    select coalesce(max(run_date) + 1, v_schedule.active_from_date) into v_date
      from settlement_scheduled_runs where owner_type = v_schedule.owner_type;
    v_date := greatest(v_date, v_schedule.active_from_date, v_end - 30);
    while v_date <= v_end loop
      if ((v_date + v_schedule.scheduled_time) at time zone 'Africa/Lagos') <= p_now then
        insert into settlement_scheduled_runs(owner_type, run_date, scheduled_for)
        values (v_schedule.owner_type, v_date, (v_date + v_schedule.scheduled_time) at time zone 'Africa/Lagos')
        on conflict (owner_type, run_date) do nothing;
        get diagnostics v_count = row_count;
        if v_count > 0 then
          insert into settlement_scheduled_run_events(run_id, new_status, event_type, detail)
          select id, 'queued', 'enqueued', jsonb_build_object('timezone', 'Africa/Lagos')
            from settlement_scheduled_runs where owner_type = v_schedule.owner_type and run_date = v_date;
          v_inserted := v_inserted + 1;
        end if;
      end if;
      v_date := v_date + 1;
    end loop;
  end loop;
  return v_inserted;
end;
$$;

create function settlement_schedule_tick()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_run settlement_scheduled_runs;
  v_policy settlement_schedules;
  v_result jsonb;
  v_created integer;
  v_exceptions integer;
  v_amount bigint;
  v_processed integer := 0;
  v_claimed integer := 0;
begin
  -- Claims are committed by the previous tick. A timed-out claim is safe to retry.
  for v_run in select * from settlement_scheduled_runs
    where status = 'claimed' and claim_expires_at < now() for update skip locked loop
    insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, detail)
    values (v_run.id, 'claimed', 'queued', 'interrupted', v_run.attempt_count, jsonb_build_object('reason', 'claim lease expired; retrying'));
    update settlement_scheduled_runs set status = 'queued', claim_expires_at = null where id = v_run.id;
  end loop;

  for v_run in select * from settlement_scheduled_runs where status = 'claimed'
    order by scheduled_for, owner_type for update skip locked loop
    select * into v_policy from settlement_schedules where owner_type = v_run.owner_type;
    if not found or not v_policy.enabled or v_policy.paused then
      update settlement_scheduled_runs set status = 'paused', claim_expires_at = null where id = v_run.id;
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, detail)
        values (v_run.id, 'claimed', 'paused', 'paused', v_run.attempt_count, jsonb_build_object('reason', 'schedule disabled or paused'));
      continue;
    end if;
    begin
      update settlement_scheduled_runs set status = 'running', started_at = coalesce(started_at, now()) where id = v_run.id;
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt)
        values (v_run.id, 'claimed', 'running', 'started', v_run.attempt_count);
      v_result := _create_simulated_settlements_for_owner_type(v_run.run_date, v_policy.updated_by, v_run.owner_type, v_run.scheduled_for);
      v_created := coalesce((v_result ->> 'created')::integer, 0);
      v_exceptions := coalesce((v_result ->> 'exceptions')::integer, 0);
      v_amount := coalesce((v_result ->> 'amount_kobo')::bigint, 0);
      update settlement_scheduled_runs set status = case when v_exceptions > 0 then 'needs_attention' else 'succeeded' end,
        created_count = v_created, exception_count = v_exceptions, amount_kobo = v_amount,
        claim_expires_at = null, completed_at = now(), last_error = null where id = v_run.id;
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, detail, actor_id)
        values (v_run.id, 'running', case when v_exceptions > 0 then 'needs_attention' else 'succeeded' end,
          'completed', v_run.attempt_count, v_result, v_policy.updated_by);
    exception when others then
      update settlement_scheduled_runs set status = 'failed', exception_count = exception_count + 1,
        claim_expires_at = null, completed_at = now(), last_error = left(sqlerrm, 1000) where id = v_run.id;
      insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, detail, actor_id)
        values (v_run.id, 'running', 'failed', 'failed', v_run.attempt_count,
          jsonb_build_object('error', left(sqlerrm, 1000), 'sqlstate', sqlstate), v_policy.updated_by);
    end;
    v_processed := v_processed + 1;
  end loop;

  perform settlement_schedule_enqueue_due(now());
  for v_run in select r.* from settlement_scheduled_runs r join settlement_schedules s using (owner_type)
    where r.status = 'queued' and r.scheduled_for <= now() and s.enabled and not s.paused
    order by r.scheduled_for, r.owner_type for update of r skip locked loop
    update settlement_scheduled_runs set status = 'claimed', attempt_count = attempt_count + 1,
      claim_expires_at = now() + interval '10 minutes' where id = v_run.id;
    insert into settlement_scheduled_run_events(run_id, previous_status, new_status, event_type, attempt, detail)
      values (v_run.id, 'queued', 'claimed', 'claimed', v_run.attempt_count + 1,
        jsonb_build_object('lease_until', now() + interval '10 minutes'));
    v_claimed := v_claimed + 1;
  end loop;
  return jsonb_build_object('processed', v_processed, 'claimed', v_claimed, 'simulated_only', true);
end;
$$;
revoke all on function settlement_schedule_enqueue_due(timestamptz) from public, anon, authenticated;
revoke all on function settlement_schedule_tick() from public, anon, authenticated;
grant execute on function settlement_schedule_enqueue_due(timestamptz) to service_role;
grant execute on function settlement_schedule_tick() to service_role;

-- Settlement lifecycle notifications use the established vendor and rider
-- feeds. The vendor notification trigger also handles existing web push;
-- rider_notifications is delivered through the rider app's Realtime feed.
alter table notifications
  add column settlement_id uuid references simulated_settlements(id) on delete cascade,
  add column settlement_status text,
  add column simulation_only boolean not null default false,
  add constraint notifications_settlement_shape check (
    (settlement_id is null and settlement_status is null and not simulation_only)
    or (settlement_id is not null and vendor_id is not null and customer_id is null
      and settlement_status is not null and simulation_only)
  );
create unique index notifications_settlement_dedupe_idx
  on notifications (settlement_id, settlement_status) where settlement_id is not null;

alter table rider_notifications
  add column settlement_id uuid references simulated_settlements(id) on delete cascade,
  add column settlement_status text,
  add column simulation_only boolean not null default false,
  add constraint rider_notifications_settlement_shape check (
    (settlement_id is null and settlement_status is null and not simulation_only)
    or (settlement_id is not null and settlement_status is not null and simulation_only)
  );
create unique index rider_notifications_settlement_dedupe_idx
  on rider_notifications (settlement_id, settlement_status) where settlement_id is not null;

create function notify_settlement_beneficiary()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_settlement simulated_settlements;
  v_title text;
  v_body text;
  v_status_label text;
begin
  select * into v_settlement from simulated_settlements where id = new.settlement_id;
  if not found then return new; end if;
  v_status_label := case new.new_status
    when 'scheduled' then 'scheduled'
    when 'processing' then 'processing'
    when 'succeeded' then 'successful'
    when 'failed' then 'failed'
    when 'reversed' then 'reversed'
    when 'under_review' then 'requires review'
    else null
  end;
  if v_status_label is null then return new; end if;
  v_title := 'Simulated settlement ' || v_status_label;
  v_body := format('Your simulated settlement for NGN %s is %s. Simulation only; no money was sent.',
    to_char(v_settlement.amount_kobo / 100.0, 'FM999999999999990.00'), v_status_label);
  if v_settlement.owner_type = 'vendor' then
    insert into notifications (vendor_id, title, body, settlement_id, settlement_status, simulation_only)
    values (v_settlement.owner_id, v_title, v_body, v_settlement.id, new.new_status, true)
    on conflict do nothing;
  else
    insert into rider_notifications (rider_id, title, body, settlement_id, settlement_status, simulation_only)
    values (v_settlement.owner_id, v_title, v_body, v_settlement.id, new.new_status, true)
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function notify_settlement_beneficiary() from public, anon, authenticated;
create trigger settlement_events_notify_beneficiary
  after insert on settlement_events for each row execute function notify_settlement_beneficiary();

create function admin_settlement_schedule_monitoring()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_jobs jsonb := '[]'::jsonb; v_schedules jsonb; v_counts jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('owner_type', owner_type, 'enabled', enabled, 'paused', paused,
      'scheduled_time', scheduled_time, 'timezone', timezone, 'active_from_date', active_from_date) order by owner_type), '[]'::jsonb)
    into v_schedules from settlement_schedules;
  select jsonb_build_object('queued', count(*) filter (where status = 'queued'),
      'claimed', count(*) filter (where status = 'claimed'), 'running', count(*) filter (where status = 'running'),
      'failed', count(*) filter (where status = 'failed'), 'needs_attention', count(*) filter (where status = 'needs_attention'))
    into v_counts from settlement_scheduled_runs;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('jobname', jobname, 'schedule', schedule, 'active', active)), '[]'::jsonb)
      from cron.job where jobname = 'settlement-simulation-tick'$q$ into v_jobs;
  end if;
  return jsonb_build_object('schedules', v_schedules, 'run_counts', v_counts, 'recent_runs',
    (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc), '[]'::jsonb)
      from (select owner_type, run_date, status, attempt_count, created_count, exception_count, amount_kobo,
        last_error, scheduled_for, created_at, completed_at from settlement_scheduled_runs
        order by created_at desc limit 20) r), 'cron_jobs', v_jobs, 'simulated_only', true);
end;
$$;

create function admin_settlement_reconciliation_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if p_from is not null and p_to is not null and (p_to < p_from or p_to - p_from > 92) then
    raise exception 'reconciliation date range must be at most 93 days' using errcode = '23514';
  end if;
  return jsonb_build_object(
    'runs', (select coalesce(jsonb_agg(to_jsonb(r) order by run_date desc, owner_type), '[]'::jsonb)
      from settlement_scheduled_runs r where (p_from is null or run_date >= p_from)
        and (p_to is null or run_date <= p_to) and status in ('failed', 'needs_attention', 'paused')),
    'settlement_exceptions', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'owner_type', s.owner_type,
      'owner_id', s.owner_id, 'run_date', s.run_date, 'amount_kobo', s.amount_kobo, 'status', s.status,
      'reason', s.review_reason)), '[]'::jsonb) from simulated_settlements s where s.status = 'under_review'
        and (p_from is null or s.run_date >= p_from) and (p_to is null or s.run_date <= p_to)),
    'unallocated_earnings', (select coalesce(sum(le.amount_kobo), 0) from ledger_entries le
      where le.direction = 'credit' and le.entry_type = 'escrow_release' and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id)),
    'beneficiary_balance_mismatches', (select coalesce(jsonb_agg(jsonb_build_object(
        'owner_type', a.owner_type, 'owner_id', a.owner_id, 'ledger_balance_kobo', coalesce(b.balance_kobo, 0),
        'unallocated_earnings_kobo', coalesce(e.amount_kobo, 0))), '[]'::jsonb)
      from accounts a left join account_balances b on b.account_id = a.id
      left join lateral (select sum(le.amount_kobo)::bigint as amount_kobo from ledger_entries le
        where le.account_id = a.id and le.direction = 'credit' and le.entry_type = 'escrow_release'
          and le.order_id is not null and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id)) e on true
      where a.owner_type in ('vendor', 'rider') and a.kind = 'available'
        and coalesce(b.balance_kobo, 0) < coalesce(e.amount_kobo, 0)),
    'allocation_mismatches', (select coalesce(jsonb_agg(jsonb_build_object(
        'settlement_id', s.id, 'amount_kobo', s.amount_kobo, 'allocated_kobo', coalesce(i.amount_kobo, 0))), '[]'::jsonb)
      from simulated_settlements s left join lateral (select sum(si.amount_kobo)::bigint as amount_kobo
        from settlement_items si where si.settlement_id = s.id) i on true
      where s.amount_kobo <> coalesce(i.amount_kobo, 0) and s.status <> 'under_review'),
    'simulated_only', true);
end;
$$;
revoke all on function admin_settlement_schedule_monitoring() from public, anon, authenticated;
revoke all on function admin_settlement_reconciliation_report(date, date) from public, anon, authenticated;
grant execute on function admin_settlement_schedule_monitoring() to service_role;
grant execute on function admin_settlement_reconciliation_report(date, date) to service_role;

-- A completed tick commits a claim; the next tick processes it. If processing
-- is interrupted, the lease expires and the following tick records recovery.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'settlement-simulation-tick';
    perform cron.schedule('settlement-simulation-tick', '* * * * *', 'select settlement_schedule_tick();');
  else
    raise warning 'pg_cron is not enabled; settlement worker is installed but will not run until pg_cron is enabled.';
  end if;
end;
$$;

comment on table settlement_schedules is 'Independent vendor and rider daily schedules. Disabled by default; timezone is fixed to Africa/Lagos.';
comment on table settlement_scheduled_runs is 'Durable execution history for simulation-only previews; claim leases allow recovery after interruption.';
comment on table settlement_scheduled_run_events is 'Append-only history of schedule execution, claims, pauses, retries and outcomes.';
comment on function settlement_schedule_tick() is 'Scheduled preview worker. Creates simulation records only; it never calls a transfer provider or writes ledger entries.';
