-- pgTAP: server-side rider location rate and movement checks (0134).
begin;
select plan(22);

select ok(has_function_privilege('authenticated', 'public.update_rider_location(double precision, double precision)', 'execute'),
  'authenticated riders can call the location RPC');
select ok(not has_function_privilege('anon', 'public.update_rider_location(double precision, double precision)', 'execute'),
  'anonymous users cannot call the location RPC');

select tests.create_supabase_user('rlg_rider');
select tests.create_supabase_user('rlg_suspended');
insert into public.riders (user_id, is_online, kyc_status)
values (tests.get_supabase_uid('rlg_rider'), true, 'approved');
insert into public.riders (user_id, is_online, kyc_status)
values (tests.get_supabase_uid('rlg_suspended'), true, 'approved');
update public.profiles set status = 'suspended'
where id = tests.get_supabase_uid('rlg_suspended');

-- These temporary rows deliberately shadow the public tables by name. The
-- definer call chain must still read/write the trusted public relations.
create temporary table profiles (id uuid primary key, status text not null);
insert into pg_temp.profiles (id, status) values
  (tests.get_supabase_uid('rlg_rider'), 'active'),
  (tests.get_supabase_uid('rlg_suspended'), 'active');
create temporary table riders (
  user_id uuid primary key,
  current_location geography,
  last_ping_at timestamptz,
  pending_location geography(point, 4326),
  location_rebase_pending_at timestamptz
);
insert into pg_temp.riders (user_id) values
  (tests.get_supabase_uid('rlg_rider')),
  (tests.get_supabase_uid('rlg_suspended'));
-- The authenticated assertions below inspect their own temporary fixture row.
-- Keep this test-only grant scoped to the session's temporary table.
grant select on pg_temp.profiles, pg_temp.riders to authenticated;

select tests.authenticate_as('rlg_suspended');
select throws_ok($$ select update_rider_location(9.05, 7.45) $$, '42501', null,
  'a suspended rider remains blocked when a temporary profiles table claims they are active');
reset role;

select tests.authenticate_as('rlg_rider');
select lives_ok($$ select update_rider_location(9.05, 7.45) $$,
  'first valid fix is accepted');
select is((select st_x(current_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.45::float8, 'first fix is stored');
select ok((select current_location is null from pg_temp.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  'a temporary riders table is not read or written by the definer RPC');
select throws_ok($$ select update_rider_location(91, 7.45) $$, '23514', null,
  'out-of-range coordinates are rejected');
select throws_ok($$ select update_rider_location(9.05, 7.45) $$, '55P03', null,
  'rapid repeated location writes are rate-limited');

reset role;
update public.riders set last_ping_at = clock_timestamp() - interval '10 seconds'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select throws_ok($$ select update_rider_location(9.05, 7.55) $$, '23514', null,
  'a rapid cross-city teleport is rejected');

reset role;
select is((select st_x(current_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.45::float8, 'rejected teleport leaves the accepted location unchanged');
update public.riders set last_ping_at = clock_timestamp() - interval '10 seconds'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select lives_ok($$ select update_rider_location(9.05, 7.451) $$,
  'plausible movement after an elapsed interval is accepted');
select is((select st_x(current_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.451::float8, 'accepted follow-up fix is stored');

reset role;
update public.riders set last_ping_at = clock_timestamp() - interval '10 minutes'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select lives_ok($$ select update_rider_location(9.2, 7.55) $$,
  'a location after a long outage is saved as a private pending baseline');
reset role;
select is((select st_x(current_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.451::float8, 'a pending post-outage fix does not replace the customer-visible location');
select is((select st_x(pending_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.55::float8, 'the post-outage candidate is held for confirmation');

select tests.authenticate_as('rlg_rider');
select throws_ok($$ select update_rider_location(9.201, 7.55) $$, '55P03', null,
  'a second location cannot confirm the baseline before 30 seconds');
reset role;
update public.riders
set location_rebase_pending_at = clock_timestamp() - interval '30 seconds'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select throws_ok($$ select update_rider_location(9.2001, 7.55) $$, '55P03', null,
  'a nearby point cannot confirm an outage baseline without 50 meters of movement');
reset role;
update public.riders
set location_rebase_pending_at = clock_timestamp() - interval '30 seconds'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select throws_ok($$ select update_rider_location(9.3, 7.55) $$, '23514', null,
  'a confirming point beyond the speed limit is rejected');
reset role;
select ok((select st_x(pending_location::geometry) = 7.55
  from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  'rejected confirmations leave the pending baseline unchanged');
update public.riders
set location_rebase_pending_at = clock_timestamp() - interval '30 seconds'
where user_id = tests.get_supabase_uid('rlg_rider');
select tests.authenticate_as('rlg_rider');
select lives_ok($$ select update_rider_location(9.201, 7.55) $$,
  'a fresh, plausibly moving point confirms the pending baseline');
reset role;
select is((select st_x(current_location::geometry) from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  7.55::float8, 'confirmed location becomes current');
select ok((select pending_location is null and location_rebase_pending_at is null
  from public.riders where user_id = tests.get_supabase_uid('rlg_rider')),
  'confirmation clears pending rebase state');

select * from finish();
rollback;
