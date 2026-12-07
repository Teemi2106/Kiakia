-- Simulated settlement foundation.
--
-- Migration history was reconciled with the sandbox payment-security branch:
-- 0126 and 0128-0136 now precede this file in order, including Monnify receipt
-- validation. This migration does not alter payment capture, refunds, the
-- ledger, or any Monnify code.
--
-- Every record written here is explicitly simulated. Settlement previews,
-- transitions, reversals, and beneficiary verification never write to
-- transactions/ledger_entries and never call a payment provider.

alter table admin_audit_log
  drop constraint admin_audit_log_target_type_check,
  add constraint admin_audit_log_target_type_check check (target_type in (
    'user', 'vendor', 'rider', 'rider_document', 'order', 'service_area', 'export',
    'platform_setting', 'message', 'fleet', 'settlement_policy', 'settlement_batch',
    'settlement_schedule', 'simulated_settlement'
  ));

create table vendor_payout_profiles (
  vendor_id uuid primary key references vendors(id) on delete cascade,
  bank_name text not null,
  bank_account_name text not null,
  bank_account_number text not null,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'requires_reverification', 'simulated_verified')),
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint vendor_payout_bank_name_valid check (char_length(btrim(bank_name)) between 2 and 100),
  constraint vendor_payout_account_name_valid check (char_length(btrim(bank_account_name)) between 2 and 150),
  constraint vendor_payout_account_number_valid check (bank_account_number ~ '^[0-9]{10}$'),
  constraint vendor_simulated_verification_timestamp check (
    (verification_status = 'simulated_verified' and verified_at is not null)
    or (verification_status <> 'simulated_verified' and verified_at is null)
  )
);

comment on table vendor_payout_profiles is
  'Private vendor payout destination. Deliberately separate from vendors because active vendor rows are publicly readable. Direct client access is denied; callers use ownership-scoped RPCs.';

alter table riders
  add column bank_verification_status text not null default 'unverified'
    check (bank_verification_status in ('unverified', 'requires_reverification', 'simulated_verified')),
  add column bank_verified_at timestamptz;

alter table riders
  add constraint rider_simulated_verification_timestamp check (
    (bank_verification_status = 'simulated_verified' and bank_verified_at is not null)
    or (bank_verification_status <> 'simulated_verified' and bank_verified_at is null)
  );

comment on column riders.bank_verification_status is
  'Payout account state. simulated_verified is an internal test result only and is never evidence of Monnify or bank verification.';

create table payout_profile_history (
  id uuid primary key default uuid_generate_v7(),
  owner_type text not null check (owner_type in ('vendor', 'rider')),
  owner_id uuid not null,
  action text not null check (action in ('created', 'changed', 'simulated_verification')),
  bank_name text not null,
  bank_account_name text not null,
  old_account_last4 text,
  new_account_last4 text,
  verification_status text not null check (verification_status in ('unverified', 'requires_reverification', 'simulated_verified')),
  actor_id uuid,
  created_at timestamptz not null default now(),
  constraint payout_profile_history_old_last4 check (old_account_last4 is null or old_account_last4 ~ '^[0-9]{4}$'),
  constraint payout_profile_history_new_last4 check (new_account_last4 is null or new_account_last4 ~ '^[0-9]{4}$')
);

create index payout_profile_history_owner_created_idx
  on payout_profile_history (owner_type, owner_id, created_at desc);

comment on table payout_profile_history is
  'Append-only payout profile audit. Stores only the last four account digits, never a full account number.';

create table settlement_policy (
  singleton boolean primary key default true check (singleton),
  frequency text not null default 'daily' check (frequency in ('daily', 'weekly', 'monthly')),
  weekly_day smallint not null default 1 check (weekly_day between 1 and 7),
  monthly_day smallint not null default 1 check (monthly_day between 1 and 28),
  scheduled_time time not null default '09:00',
  timezone text not null default 'Africa/Lagos' check (timezone = 'Africa/Lagos'),
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);

insert into settlement_policy (singleton) values (true) on conflict (singleton) do nothing;

comment on table settlement_policy is
  'Configurable schedule for settlement previews. Automation is intentionally not enabled by this table; previews are created manually by finance admins.';

create table simulated_settlements (
  id uuid primary key default uuid_generate_v7(),
  owner_type text not null check (owner_type in ('vendor', 'rider')),
  owner_id uuid not null,
  run_date date not null,
  period_start date not null,
  period_end date not null,
  amount_kobo bigint not null check (amount_kobo >= 0),
  status text not null check (status in ('scheduled', 'processing', 'succeeded', 'failed', 'reversed', 'under_review')),
  scheduled_for timestamptz not null,
  simulation_only boolean not null default true check (simulation_only),
  review_reason text,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_type, owner_id, run_date),
  constraint simulated_settlement_period_valid check (period_end >= period_start)
);

create index simulated_settlements_status_scheduled_idx
  on simulated_settlements (status, scheduled_for desc);
create index simulated_settlements_owner_created_idx
  on simulated_settlements (owner_type, owner_id, created_at desc);

comment on table simulated_settlements is
  'Simulation-only settlement lifecycle records. No row here represents an actual transfer or ledger payout.';

create table settlement_items (
  id uuid primary key default uuid_generate_v7(),
  settlement_id uuid not null references simulated_settlements(id) on delete restrict,
  source_ledger_entry_id uuid not null unique references ledger_entries(id) on delete restrict,
  order_id uuid not null references orders(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  created_at timestamptz not null default now()
);

create index settlement_items_settlement_idx on settlement_items (settlement_id);
create index settlement_items_order_idx on settlement_items (order_id);

comment on table settlement_items is
  'Immutable allocation of one existing escrow-release credit to one simulated settlement. The unique source ledger entry prevents double allocation across all settlement records.';

create table settlement_events (
  id uuid primary key default uuid_generate_v7(),
  settlement_id uuid not null references simulated_settlements(id) on delete restrict,
  previous_status text,
  new_status text not null check (new_status in ('scheduled', 'processing', 'succeeded', 'failed', 'reversed', 'under_review')),
  reason text,
  actor_id uuid,
  created_at timestamptz not null default now()
);

create index settlement_events_settlement_created_idx on settlement_events (settlement_id, created_at desc);

alter table vendor_payout_profiles enable row level security;
alter table payout_profile_history enable row level security;
alter table settlement_policy enable row level security;
alter table simulated_settlements enable row level security;
alter table settlement_items enable row level security;
alter table settlement_events enable row level security;

revoke all on vendor_payout_profiles, payout_profile_history, settlement_policy,
  simulated_settlements, settlement_items, settlement_events from public, anon, authenticated;
grant all on vendor_payout_profiles, payout_profile_history, settlement_policy,
  simulated_settlements, settlement_items, settlement_events to service_role;

create function reject_financial_history_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end;
$$;

create trigger payout_profile_history_immutable
  before update or delete on payout_profile_history
  for each row execute function reject_financial_history_mutation();
create trigger settlement_items_immutable
  before update or delete on settlement_items
  for each row execute function reject_financial_history_mutation();
create trigger settlement_events_immutable
  before update or delete on settlement_events
  for each row execute function reject_financial_history_mutation();

create function protect_simulated_settlement_snapshot()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'simulated settlements cannot be deleted' using errcode = '55000';
  end if;
  if new.id is distinct from old.id
     or new.owner_type is distinct from old.owner_type
     or new.owner_id is distinct from old.owner_id
     or new.run_date is distinct from old.run_date
     or new.period_start is distinct from old.period_start
     or new.period_end is distinct from old.period_end
     or new.amount_kobo is distinct from old.amount_kobo
     or new.scheduled_for is distinct from old.scheduled_for
     or new.simulation_only is distinct from old.simulation_only
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'simulated settlement snapshots are immutable' using errcode = '55000';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger simulated_settlement_snapshot_immutable
  before update or delete on simulated_settlements
  for each row execute function protect_simulated_settlement_snapshot();

create function next_settlement_at(
  p_run_date date,
  p_frequency text,
  p_weekly_day smallint,
  p_monthly_day smallint,
  p_scheduled_time time
)
returns timestamptz
language plpgsql
stable
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_date date;
  v_day integer;
begin
  v_date := p_run_date + 1;
  if p_frequency = 'weekly' then
    v_date := v_date + ((p_weekly_day - extract(isodow from v_date)::integer + 7) % 7);
  elsif p_frequency = 'monthly' then
    v_day := least(p_monthly_day, extract(day from (date_trunc('month', v_date::timestamp) + interval '1 month - 1 day'))::integer);
    v_date := make_date(extract(year from v_date)::integer, extract(month from v_date)::integer, v_day);
    if v_date <= p_run_date then
      v_date := (date_trunc('month', v_date::timestamp) + interval '1 month')::date;
      v_day := least(p_monthly_day, extract(day from (date_trunc('month', v_date::timestamp) + interval '1 month - 1 day'))::integer);
      v_date := make_date(extract(year from v_date)::integer, extract(month from v_date)::integer, v_day);
    end if;
  end if;
  return (v_date + p_scheduled_time) at time zone 'Africa/Lagos';
end;
$$;

create function _vendor_payout_scope(p_actor_id uuid, p_write boolean default false)
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_vendor_id uuid;
  v_role text;
begin
  select vendor_id, role into v_vendor_id, v_role
  from vendor_staff
  where user_id = p_actor_id
  order by vendor_id
  limit 1;
  if v_vendor_id is null then
    raise exception 'payout profile is not available to this account' using errcode = '42501';
  end if;
  if p_write and v_role not in ('vendor_owner', 'vendor_manager') then
    raise exception 'only a vendor owner or manager can change payout details' using errcode = '42501';
  end if;
  return v_vendor_id;
end;
$$;

revoke all on function reject_financial_history_mutation() from public, anon, authenticated;
revoke all on function protect_simulated_settlement_snapshot() from public, anon, authenticated;
revoke all on function next_settlement_at(date, text, smallint, smallint, time) from public, anon, authenticated;
revoke all on function _vendor_payout_scope(uuid, boolean) from public, anon, authenticated;
grant execute on function _vendor_payout_scope(uuid, boolean) to service_role;

create or replace function update_rider_bank_details(
  p_bank_name text,
  p_account_name text,
  p_account_number text
)
returns riders
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_rider riders;
  v_bank_name text := btrim(p_bank_name);
  v_account_name text := btrim(p_account_name);
  v_account_number text := btrim(p_account_number);
  v_action text;
  v_old_last4 text;
  v_changed boolean;
begin
  if auth.uid() is null then
    raise exception 'update_rider_bank_details: no authenticated caller' using errcode = '42501';
  end if;
  perform _assert_active_caller();
  if v_bank_name is null or char_length(v_bank_name) not between 2 and 100 then
    raise exception 'update_rider_bank_details: bank name must be between 2 and 100 characters' using errcode = '23514';
  end if;
  if v_account_name is null or char_length(v_account_name) not between 2 and 150 then
    raise exception 'update_rider_bank_details: account name must be between 2 and 150 characters' using errcode = '23514';
  end if;
  if v_account_number is null or v_account_number !~ '^[0-9]{10}$' then
    raise exception 'update_rider_bank_details: account number must contain exactly 10 digits' using errcode = '23514';
  end if;

  select * into v_rider from riders where user_id = auth.uid() for update;
  if not found then
    raise exception 'update_rider_bank_details: no rider row for the caller -- call register_rider() first' using errcode = 'P0002';
  end if;
  v_changed := (v_rider.bank_name, v_rider.bank_account_name, v_rider.bank_account_number)
    is distinct from (v_bank_name, v_account_name, v_account_number);
  if v_rider.bank_account_number is not null then v_old_last4 := right(v_rider.bank_account_number, 4); end if;
  if v_rider.bank_account_number is null then v_action := 'created'; else v_action := 'changed'; end if;

  update riders
  set bank_name = v_bank_name,
      bank_account_name = v_account_name,
      bank_account_number = v_account_number,
      bank_verification_status = case when v_changed then 'requires_reverification' else bank_verification_status end,
      bank_verified_at = case when v_changed then null else bank_verified_at end,
      updated_at = case when v_changed then now() else updated_at end
  where user_id = auth.uid()
  returning * into v_rider;

  if v_changed then
    insert into payout_profile_history (
      owner_type, owner_id, action, bank_name, bank_account_name, old_account_last4,
      new_account_last4, verification_status, actor_id
    ) values (
      'rider', auth.uid(), v_action, v_bank_name, v_account_name, v_old_last4,
      right(v_account_number, 4), v_rider.bank_verification_status, auth.uid()
    );
  end if;
  return v_rider;
end;
$$;

comment on function update_rider_bank_details(text, text, text) is
  'Updates only the authenticated rider''s bank details. Changed details require reverification; history stores only the final four digits. Verification remains simulated until a separate authorized production integration is approved.';

revoke execute on function update_rider_bank_details(text, text, text) from public, anon;
grant execute on function update_rider_bank_details(text, text, text) to authenticated;

create function update_vendor_payout_profile(
  p_bank_name text,
  p_account_name text,
  p_account_number text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_vendor_id uuid;
  v_old vendor_payout_profiles;
  v_bank_name text := btrim(p_bank_name);
  v_account_name text := btrim(p_account_name);
  v_account_number text := btrim(p_account_number);
  v_action text;
  v_changed boolean;
begin
  if auth.uid() is null then raise exception 'update_vendor_payout_profile: no authenticated caller' using errcode = '42501'; end if;
  v_vendor_id := _vendor_payout_scope(auth.uid(), true);
  if v_bank_name is null or char_length(v_bank_name) not between 2 and 100 then
    raise exception 'update_vendor_payout_profile: bank name must be between 2 and 100 characters' using errcode = '23514';
  end if;
  if v_account_name is null or char_length(v_account_name) not between 2 and 150 then
    raise exception 'update_vendor_payout_profile: account name must be between 2 and 150 characters' using errcode = '23514';
  end if;
  if v_account_number is null or v_account_number !~ '^[0-9]{10}$' then
    raise exception 'update_vendor_payout_profile: account number must contain exactly 10 digits' using errcode = '23514';
  end if;

  select * into v_old from vendor_payout_profiles where vendor_id = v_vendor_id for update;
  v_changed := not found or (v_old.bank_name, v_old.bank_account_name, v_old.bank_account_number)
    is distinct from (v_bank_name, v_account_name, v_account_number);
  if not found then v_action := 'created'; else v_action := 'changed'; end if;

  insert into vendor_payout_profiles (
    vendor_id, bank_name, bank_account_name, bank_account_number,
    verification_status, verified_at, updated_at
  ) values (
    v_vendor_id, v_bank_name, v_account_name, v_account_number,
    case when v_changed then 'requires_reverification' else v_old.verification_status end,
    case when v_changed then null else v_old.verified_at end,
    now()
  )
  on conflict (vendor_id) do update set
    bank_name = excluded.bank_name,
    bank_account_name = excluded.bank_account_name,
    bank_account_number = excluded.bank_account_number,
    verification_status = excluded.verification_status,
    verified_at = excluded.verified_at,
    updated_at = excluded.updated_at;

  if v_changed then
    insert into payout_profile_history (
      owner_type, owner_id, action, bank_name, bank_account_name, old_account_last4,
      new_account_last4, verification_status, actor_id
    ) values (
      'vendor', v_vendor_id, v_action, v_bank_name, v_account_name,
      case when v_old.bank_account_number is null then null else right(v_old.bank_account_number, 4) end,
      right(v_account_number, 4), 'requires_reverification', auth.uid()
    );
  end if;

  return jsonb_build_object(
    'owner_id', v_vendor_id,
    'bank_name', v_bank_name,
    'account_name', v_account_name,
    'masked_account_number', '•••• ' || right(v_account_number, 4),
    'verification_status', case when v_changed then 'requires_reverification' else v_old.verification_status end,
    'verified_at', case when v_changed then null else v_old.verified_at end
  );
end;
$$;

revoke execute on function update_vendor_payout_profile(text, text, text) from public, anon;
grant execute on function update_vendor_payout_profile(text, text, text) to authenticated;

create function get_my_payout_profile(p_owner_type text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_bank_name text;
  v_account_name text;
  v_account_number text;
  v_status text;
  v_verified_at timestamptz;
  v_updated_at timestamptz;
begin
  if auth.uid() is null then raise exception 'get_my_payout_profile: no authenticated caller' using errcode = '42501'; end if;
  if p_owner_type = 'rider' then
    select r.user_id, r.bank_name, r.bank_account_name, r.bank_account_number,
           r.bank_verification_status, r.bank_verified_at, r.updated_at
      into v_owner_id, v_bank_name, v_account_name, v_account_number, v_status, v_verified_at, v_updated_at
    from riders r where r.user_id = auth.uid();
  elsif p_owner_type = 'vendor' then
    v_owner_id := _vendor_payout_scope(auth.uid(), false);
    select p.bank_name, p.bank_account_name, p.bank_account_number, p.verification_status, p.verified_at, p.updated_at
      into v_bank_name, v_account_name, v_account_number, v_status, v_verified_at, v_updated_at
    from vendor_payout_profiles p where p.vendor_id = v_owner_id;
  else
    raise exception 'get_my_payout_profile: owner type must be vendor or rider' using errcode = '23514';
  end if;
  if v_owner_id is null then raise exception 'get_my_payout_profile: beneficiary record not found' using errcode = 'P0002'; end if;

  return jsonb_build_object(
    'owner_type', p_owner_type,
    'owner_id', v_owner_id,
    'bank_name', v_bank_name,
    'account_name', v_account_name,
    'masked_account_number', case when v_account_number is null then null else '•••• ' || right(v_account_number, 4) end,
    'verification_status', coalesce(v_status, 'unverified'),
    'verified_at', v_verified_at,
    'updated_at', v_updated_at,
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', h.action, 'bank_name', h.bank_name, 'account_name', h.bank_account_name,
        'old_account_last4', h.old_account_last4, 'new_account_last4', h.new_account_last4,
        'verification_status', h.verification_status, 'created_at', h.created_at
      ) order by h.created_at desc)
      from (select * from payout_profile_history where owner_type = p_owner_type and owner_id = v_owner_id order by created_at desc limit 10) h
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function get_my_payout_profile(text) from public, anon;
grant execute on function get_my_payout_profile(text) to authenticated;

create function simulate_my_payout_account_verification(p_owner_type text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_bank_name text;
  v_account_name text;
  v_account_number text;
begin
  if auth.uid() is null then raise exception 'simulate_my_payout_account_verification: no authenticated caller' using errcode = '42501'; end if;
  if p_owner_type = 'rider' then
    update riders set bank_verification_status = 'simulated_verified', bank_verified_at = now(), updated_at = now()
    where user_id = auth.uid() and bank_name is not null and bank_account_name is not null and bank_account_number is not null
    returning user_id, bank_name, bank_account_name, bank_account_number into v_owner_id, v_bank_name, v_account_name, v_account_number;
  elsif p_owner_type = 'vendor' then
    v_owner_id := _vendor_payout_scope(auth.uid(), true);
    update vendor_payout_profiles set verification_status = 'simulated_verified', verified_at = now(), updated_at = now()
    where vendor_id = v_owner_id
    returning bank_name, bank_account_name, bank_account_number into v_bank_name, v_account_name, v_account_number;
  else
    raise exception 'simulate_my_payout_account_verification: owner type must be vendor or rider' using errcode = '23514';
  end if;
  if v_owner_id is null or v_bank_name is null or v_account_name is null or v_account_number is null then raise exception 'simulate_my_payout_account_verification: save complete payout details first' using errcode = '23514'; end if;

  insert into payout_profile_history (
    owner_type, owner_id, action, bank_name, bank_account_name, new_account_last4,
    verification_status, actor_id
  ) values (
    p_owner_type, v_owner_id, 'simulated_verification', v_bank_name, v_account_name,
    right(v_account_number, 4), 'simulated_verified', auth.uid()
  );
  return jsonb_build_object('owner_id', v_owner_id, 'verification_status', 'simulated_verified', 'verified_at', now());
end;
$$;

revoke execute on function simulate_my_payout_account_verification(text) from public, anon;
grant execute on function simulate_my_payout_account_verification(text) to authenticated;

create function get_settlement_policy()
returns table (frequency text, weekly_day smallint, monthly_day smallint, scheduled_time time, timezone text)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select p.frequency, p.weekly_day, p.monthly_day, p.scheduled_time, p.timezone from settlement_policy p where p.singleton
$$;

revoke execute on function get_settlement_policy() from public, anon;
grant execute on function get_settlement_policy() to authenticated;

create function get_my_simulated_settlements(p_owner_type text, p_limit integer default 20)
returns table (
  settlement_id uuid,
  owner_type text,
  amount_kobo bigint,
  status text,
  run_date date,
  period_start date,
  period_end date,
  scheduled_for timestamptz,
  review_reason text,
  order_codes text[],
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner_id uuid;
begin
  if auth.uid() is null then raise exception 'get_my_simulated_settlements: no authenticated caller' using errcode = '42501'; end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'get_my_simulated_settlements: limit must be 1-100' using errcode = '23514'; end if;
  if p_owner_type = 'rider' then
    select r.user_id into v_owner_id from riders r where r.user_id = auth.uid();
  elsif p_owner_type = 'vendor' then
    v_owner_id := _vendor_payout_scope(auth.uid(), false);
  else
    raise exception 'get_my_simulated_settlements: owner type must be vendor or rider' using errcode = '23514';
  end if;
  if v_owner_id is null then raise exception 'get_my_simulated_settlements: beneficiary record not found' using errcode = 'P0002'; end if;

  return query
  select s.id, s.owner_type, s.amount_kobo, s.status, s.run_date, s.period_start, s.period_end,
         s.scheduled_for, s.review_reason,
         coalesce(array_agg(distinct o.code) filter (where o.code is not null), '{}'::text[]), s.created_at
  from simulated_settlements s
  left join settlement_items si on si.settlement_id = s.id
  left join orders o on o.id = si.order_id
  where s.owner_type = p_owner_type and s.owner_id = v_owner_id and s.simulation_only
  group by s.id
  order by s.created_at desc
  limit p_limit;
end;
$$;

revoke execute on function get_my_simulated_settlements(text, integer) from public, anon;
grant execute on function get_my_simulated_settlements(text, integer) to authenticated;

create function get_rider_earnings_periods()
returns table (today_kobo bigint, week_kobo bigint, month_kobo bigint, pending_kobo bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_week_start date;
  v_month_start date;
  v_account_id uuid;
begin
  if auth.uid() is null then raise exception 'get_rider_earnings_periods: no authenticated caller' using errcode = '42501'; end if;
  if not exists (select 1 from riders r where r.user_id = auth.uid()) then
    raise exception 'get_rider_earnings_periods: rider record not found' using errcode = 'P0002';
  end if;
  v_week_start := v_today - (extract(isodow from v_today)::integer - 1);
  v_month_start := date_trunc('month', v_today::timestamp)::date;
  select a.id into v_account_id from accounts a where a.owner_type = 'rider' and a.owner_id = auth.uid() and a.kind = 'available';

  return query
  with periods as (
    select
      coalesce(sum(le.amount_kobo) filter (where le.created_at >= (v_today::timestamp at time zone 'Africa/Lagos') and le.created_at < ((v_today + 1)::timestamp at time zone 'Africa/Lagos')), 0)::bigint as today_kobo,
      coalesce(sum(le.amount_kobo) filter (where le.created_at >= (v_week_start::timestamp at time zone 'Africa/Lagos')), 0)::bigint as week_kobo,
      coalesce(sum(le.amount_kobo) filter (where le.created_at >= (v_month_start::timestamp at time zone 'Africa/Lagos')), 0)::bigint as month_kobo
    from ledger_entries le
    where le.account_id = v_account_id and le.direction = 'credit' and le.entry_type = 'escrow_release'
  ), pending as (
    select coalesce(sum(o.rider_fee_kobo), 0)::bigint as pending_kobo
    from orders o
    where o.rider_id = auth.uid()
      and o.payment_status = 'paid'
      and o.status in ('rider_assigned', 'picked_up', 'in_transit', 'arrived')
      and not exists (select 1 from transactions t where t.reference in (o.code || '-escrow', o.code || '-refund'))
  )
  select periods.today_kobo, periods.week_kobo, periods.month_kobo, pending.pending_kobo from periods cross join pending;
end;
$$;

revoke execute on function get_rider_earnings_periods() from public, anon;
grant execute on function get_rider_earnings_periods() to authenticated;

create function get_vendor_earnings_periods()
returns table (today_kobo bigint, week_kobo bigint, month_kobo bigint, settled_kobo bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_vendor_id uuid;
  v_account_id uuid;
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_week_start date;
  v_month_start date;
begin
  if auth.uid() is null then raise exception 'get_vendor_earnings_periods: no authenticated caller' using errcode = '42501'; end if;
  v_vendor_id := _vendor_payout_scope(auth.uid(), false);
  v_week_start := v_today - (extract(isodow from v_today)::integer - 1);
  v_month_start := date_trunc('month', v_today::timestamp)::date;
  select a.id into v_account_id from accounts a where a.owner_type = 'vendor' and a.owner_id = v_vendor_id and a.kind = 'available';

  return query
  select
    coalesce(sum(le.amount_kobo) filter (where le.entry_type = 'escrow_release' and le.direction = 'credit' and le.created_at >= (v_today::timestamp at time zone 'Africa/Lagos') and le.created_at < ((v_today + 1)::timestamp at time zone 'Africa/Lagos')), 0)::bigint,
    coalesce(sum(le.amount_kobo) filter (where le.entry_type = 'escrow_release' and le.direction = 'credit' and le.created_at >= (v_week_start::timestamp at time zone 'Africa/Lagos')), 0)::bigint,
    coalesce(sum(le.amount_kobo) filter (where le.entry_type = 'escrow_release' and le.direction = 'credit' and le.created_at >= (v_month_start::timestamp at time zone 'Africa/Lagos')), 0)::bigint,
    coalesce(sum(le.amount_kobo) filter (where le.entry_type = 'payout' and le.direction = 'debit'), 0)::bigint
  from ledger_entries le where le.account_id = v_account_id;
end;
$$;

revoke execute on function get_vendor_earnings_periods() from public, anon;
grant execute on function get_vendor_earnings_periods() to authenticated;

create function admin_update_settlement_policy(
  p_frequency text,
  p_weekly_day smallint,
  p_monthly_day smallint,
  p_scheduled_time time,
  p_actor_id uuid
)
returns settlement_policy
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_before settlement_policy;
  v_after settlement_policy;
begin
  perform _assert_admin_actor('admin_update_settlement_policy', p_actor_id, 'finance');
  if p_frequency not in ('daily', 'weekly', 'monthly') then raise exception 'frequency must be daily, weekly or monthly' using errcode = '23514'; end if;
  if p_weekly_day not between 1 and 7 or p_monthly_day not between 1 and 28 then raise exception 'weekly day must be 1-7 and monthly day must be 1-28' using errcode = '23514'; end if;
  if p_scheduled_time is null then raise exception 'scheduled time is required' using errcode = '23514'; end if;
  select * into v_before from settlement_policy where singleton for update;
  update settlement_policy set frequency = p_frequency, weekly_day = p_weekly_day,
    monthly_day = p_monthly_day, scheduled_time = p_scheduled_time,
    updated_by = p_actor_id, updated_at = now()
  where singleton returning * into v_after;
  if (v_before.frequency, v_before.weekly_day, v_before.monthly_day, v_before.scheduled_time)
      is distinct from (v_after.frequency, v_after.weekly_day, v_after.monthly_day, v_after.scheduled_time) then
    perform _write_admin_audit(p_actor_id, 'settlement.policy.update', 'settlement_policy', uuid_generate_v7(), null,
      jsonb_build_object('before', jsonb_build_object('frequency', v_before.frequency, 'weekly_day', v_before.weekly_day, 'monthly_day', v_before.monthly_day, 'scheduled_time', v_before.scheduled_time),
                         'after', jsonb_build_object('frequency', v_after.frequency, 'weekly_day', v_after.weekly_day, 'monthly_day', v_after.monthly_day, 'scheduled_time', v_after.scheduled_time)));
  end if;
  return v_after;
end;
$$;

revoke execute on function admin_update_settlement_policy(text, smallint, smallint, time, uuid) from public, anon, authenticated;
grant execute on function admin_update_settlement_policy(text, smallint, smallint, time, uuid) to service_role;

create function admin_create_simulated_settlements(p_run_date date, p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_policy settlement_policy;
  v_account record;
  v_balance bigint;
  v_unallocated bigint;
  v_period_start date;
  v_period_end date;
  v_profile_status text;
  v_next timestamptz;
  v_status text;
  v_reason text;
  v_settlement_id uuid;
  v_batch_id uuid := uuid_generate_v7();
  v_created integer := 0;
  v_review integer := 0;
  v_total bigint := 0;
  v_items integer := 0;
begin
  perform _assert_admin_actor('admin_create_simulated_settlements', p_actor_id, 'finance');
  if p_run_date is null then raise exception 'run date is required' using errcode = '23514'; end if;
  select * into v_policy from settlement_policy where singleton;
  v_next := next_settlement_at(p_run_date, v_policy.frequency, v_policy.weekly_day, v_policy.monthly_day, v_policy.scheduled_time);

  for v_account in
    select a.id as account_id, a.owner_type, a.owner_id
    from accounts a
    where a.owner_type in ('vendor', 'rider') and a.kind = 'available'
    order by a.owner_type, a.owner_id
    for update of a
  loop
    if exists (
      select 1 from simulated_settlements s
      where s.owner_type = v_account.owner_type and s.owner_id = v_account.owner_id and s.run_date = p_run_date
    ) then
      continue;
    end if;

    select coalesce(sum(case when le.direction = 'credit' then le.amount_kobo else -le.amount_kobo end), 0)::bigint
      into v_balance from ledger_entries le where le.account_id = v_account.account_id;
    select coalesce(sum(le.amount_kobo), 0)::bigint into v_unallocated
      from ledger_entries le
      where le.account_id = v_account.account_id and le.direction = 'credit' and le.entry_type = 'escrow_release'
        and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);

    if v_unallocated <= 0 then continue; end if;
    select min((le.created_at at time zone 'Africa/Lagos')::date), max((le.created_at at time zone 'Africa/Lagos')::date)
      into v_period_start, v_period_end
      from ledger_entries le
      where le.account_id = v_account.account_id and le.direction = 'credit' and le.entry_type = 'escrow_release'
        and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);
    v_profile_status := null;
    if v_account.owner_type = 'vendor' then
      select vp.verification_status into v_profile_status from vendor_payout_profiles vp where vp.vendor_id = v_account.owner_id;
    else
      select r.bank_verification_status into v_profile_status from riders r where r.user_id = v_account.owner_id;
    end if;

    v_status := case when v_profile_status = 'simulated_verified' then 'scheduled' else 'under_review' end;
    v_reason := case when v_status = 'under_review' then 'beneficiary_account_requires_simulated_verification' else null end;
    if v_balance < v_unallocated then
      v_status := 'under_review';
      v_reason := 'available_balance_below_unallocated_earnings';
      v_settlement_id := uuid_generate_v7();
      insert into simulated_settlements (
        id, owner_type, owner_id, run_date, period_start, period_end, amount_kobo,
        status, scheduled_for, review_reason, created_by
      ) values (
        v_settlement_id, v_account.owner_type, v_account.owner_id, p_run_date, coalesce(v_period_start, p_run_date), coalesce(v_period_end, p_run_date),
        0, v_status, v_next, v_reason, p_actor_id
      );
    else
      v_settlement_id := uuid_generate_v7();
      insert into simulated_settlements (
        id, owner_type, owner_id, run_date, period_start, period_end, amount_kobo,
        status, scheduled_for, review_reason, created_by
      ) values (
        v_settlement_id, v_account.owner_type, v_account.owner_id, p_run_date, coalesce(v_period_start, p_run_date), coalesce(v_period_end, p_run_date),
        v_unallocated, v_status, v_next, v_reason, p_actor_id
      );
      insert into settlement_items (settlement_id, source_ledger_entry_id, order_id, amount_kobo)
      select v_settlement_id, le.id, le.order_id, le.amount_kobo
      from ledger_entries le
      where le.account_id = v_account.account_id and le.direction = 'credit' and le.entry_type = 'escrow_release'
        and le.order_id is not null
        and not exists (select 1 from settlement_items si where si.source_ledger_entry_id = le.id);
      get diagnostics v_items = row_count;
      if v_items = 0 then
        raise exception 'simulated settlement preview found no allocatable order earnings for account %', v_account.account_id using errcode = '23514';
      end if;
      v_total := v_total + v_unallocated;
    end if;

    insert into settlement_events (settlement_id, previous_status, new_status, reason, actor_id)
      values (v_settlement_id, null, v_status, coalesce(v_reason, 'daily simulated preview created'), p_actor_id);
    v_created := v_created + 1;
    if v_status = 'under_review' then v_review := v_review + 1; end if;
  end loop;

  perform _write_admin_audit(p_actor_id, 'settlement.simulation.preview', 'settlement_batch', v_batch_id, null,
    jsonb_build_object('batch_id', v_batch_id, 'run_date', p_run_date, 'created', v_created, 'under_review', v_review, 'amount_kobo', v_total,
                       'simulated_only', true, 'scheduled_for', v_next));
  return jsonb_build_object('created', v_created, 'under_review', v_review, 'amount_kobo', v_total,
    'scheduled_for', v_next, 'frequency', v_policy.frequency, 'simulated_only', true);
end;
$$;

revoke execute on function admin_create_simulated_settlements(date, uuid) from public, anon, authenticated;
grant execute on function admin_create_simulated_settlements(date, uuid) to service_role;

create function admin_log_settlement_export(p_actor_id uuid, p_filters jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_export_id uuid := uuid_generate_v7();
  v_from date;
  v_to date;
  v_status text;
  v_owner_type text;
  v_owner_id uuid;
  v_details jsonb;
begin
  perform _assert_admin_actor('admin_log_settlement_export', p_actor_id, 'finance');
  if p_filters is null or jsonb_typeof(p_filters) <> 'object' then
    raise exception 'admin_log_settlement_export: filters must be a JSON object' using errcode = '23514';
  end if;
  begin
    v_from := (p_filters ->> 'from')::date;
    v_to := (p_filters ->> 'to')::date;
  exception when others then
    raise exception 'admin_log_settlement_export: from and to must be valid dates' using errcode = '23514';
  end;
  if v_from is null or v_to is null or v_to < v_from or (v_to - v_from) + 1 > 92 then
    raise exception 'admin_log_settlement_export: date range must be 1 to 92 days' using errcode = '23514';
  end if;
  v_status := nullif(p_filters ->> 'status', '');
  if v_status is not null and v_status not in ('scheduled', 'processing', 'succeeded', 'failed', 'reversed', 'under_review') then
    raise exception 'admin_log_settlement_export: invalid status filter' using errcode = '23514';
  end if;
  v_owner_type := nullif(p_filters ->> 'owner_type', '');
  if v_owner_type is not null and v_owner_type not in ('vendor', 'rider') then
    raise exception 'admin_log_settlement_export: invalid beneficiary type filter' using errcode = '23514';
  end if;
  begin
    v_owner_id := nullif(p_filters ->> 'owner_id', '')::uuid;
  exception when others then
    raise exception 'admin_log_settlement_export: invalid beneficiary id filter' using errcode = '23514';
  end;
  v_details := jsonb_strip_nulls(jsonb_build_object(
    'from', v_from, 'to', v_to, 'status', v_status, 'owner_type', v_owner_type, 'owner_id', v_owner_id
  ));
  perform _write_admin_audit(p_actor_id, 'export.settlement_simulations', 'export', v_export_id, null, v_details);
  return v_export_id;
end;
$$;

revoke execute on function admin_log_settlement_export(uuid, jsonb) from public, anon, authenticated;
grant execute on function admin_log_settlement_export(uuid, jsonb) to service_role;

comment on function admin_log_settlement_export(uuid, jsonb) is
  'Finance-only audit record for a settlement simulation CSV export. Validates the date and filters before any data is streamed; the export contains no bank account numbers.';

create function admin_transition_simulated_settlement(
  p_settlement_id uuid,
  p_to_status text,
  p_reason text,
  p_actor_id uuid
)
returns simulated_settlements
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_settlement simulated_settlements;
  v_reason text := nullif(btrim(p_reason), '');
  v_allowed boolean := false;
  v_previous_status text;
begin
  perform _assert_admin_actor('admin_transition_simulated_settlement', p_actor_id, 'finance');
  if p_to_status not in ('scheduled', 'processing', 'succeeded', 'failed', 'reversed', 'under_review') then
    raise exception 'unknown simulated settlement status' using errcode = '23514';
  end if;
  if p_reason is not null and char_length(p_reason) > 300 then raise exception 'reason must be 300 characters or fewer' using errcode = '23514'; end if;
  if p_to_status in ('failed', 'reversed', 'under_review') and v_reason is null then
    raise exception 'a reason is required for failed, reversed, or under-review status' using errcode = '23514';
  end if;
  select * into v_settlement from simulated_settlements where id = p_settlement_id and simulation_only for update;
  if not found then raise exception 'simulated settlement not found' using errcode = 'P0002'; end if;
  v_previous_status := v_settlement.status;
  v_allowed := case v_settlement.status
    when 'scheduled' then p_to_status in ('processing', 'under_review', 'failed')
    when 'processing' then p_to_status in ('succeeded', 'failed', 'under_review')
    when 'failed' then p_to_status = 'scheduled'
    when 'reversed' then p_to_status = 'scheduled'
    when 'under_review' then p_to_status in ('scheduled', 'failed')
    when 'succeeded' then p_to_status = 'reversed'
    else false
  end;
  if not v_allowed then raise exception 'invalid simulated settlement status change: % -> %', v_settlement.status, p_to_status using errcode = '23514'; end if;
  if p_to_status = 'scheduled' and v_settlement.amount_kobo <= 0 then
    raise exception 'a zero-value reconciliation exception cannot be scheduled' using errcode = '23514';
  end if;
  if p_to_status = 'scheduled' and exists (
    select 1 from settlement_items si join simulated_settlements s on s.id = si.settlement_id
    where si.settlement_id = v_settlement.id and s.simulation_only
  ) then
    if v_settlement.owner_type = 'vendor' and not exists (
      select 1 from vendor_payout_profiles vp where vp.vendor_id = v_settlement.owner_id and vp.verification_status = 'simulated_verified'
    ) then raise exception 'beneficiary account needs simulated verification before scheduling' using errcode = '23514'; end if;
    if v_settlement.owner_type = 'rider' and not exists (
      select 1 from riders r where r.user_id = v_settlement.owner_id and r.bank_verification_status = 'simulated_verified'
    ) then raise exception 'beneficiary account needs simulated verification before scheduling' using errcode = '23514'; end if;
  end if;
  update simulated_settlements set status = p_to_status, review_reason = case when p_to_status in ('failed', 'under_review') then v_reason else null end
    where id = v_settlement.id returning * into v_settlement;
  insert into settlement_events (settlement_id, previous_status, new_status, reason, actor_id)
    values (v_settlement.id, v_previous_status, p_to_status, v_reason, p_actor_id);
  perform _write_admin_audit(p_actor_id, 'settlement.simulation.transition', 'simulated_settlement', v_settlement.id, v_reason,
    jsonb_build_object('status', p_to_status, 'amount_kobo', v_settlement.amount_kobo, 'simulated_only', true));
  return v_settlement;
end;
$$;

revoke execute on function admin_transition_simulated_settlement(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function admin_transition_simulated_settlement(uuid, text, text, uuid) to service_role;

comment on function admin_create_simulated_settlements(date, uuid) is
  'Creates one simulation-only preview per beneficiary and run date from unallocated ledger escrow-release credits. Row locks and a unique source-entry constraint prevent concurrent duplicate allocation. It never inserts transactions or ledger entries.';
comment on function admin_transition_simulated_settlement(uuid, text, text, uuid) is
  'Finance-admin-only lifecycle for simulation records. Appends an event and admin audit entry; it never performs a bank transfer or ledger posting.';
