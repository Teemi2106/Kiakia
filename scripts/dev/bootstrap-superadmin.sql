-- One-time break-glass bootstrap for the first platform superadmin.
-- Run only in Supabase SQL Editor after verifying the selected project is
-- KiaKia Project (ref jvtgnxseilkavwqulbcc), the linked demo project.
--
-- This is intentionally not a migration. The normal admin role RPC requires
-- an existing superadmin actor and forbids self-promotion, so the project
-- owner must run this once when no platform superadmin exists. Do not use it
-- when any superadmin already exists; use the audited Admin access screen.
-- The initial grant is outside admin_audit_log because no admin actor exists;
-- Supabase SQL Editor's query history records this owner-level bootstrap.

BEGIN;

DO $bootstrap_superadmin$
DECLARE
  v_target_email constant text := 'teemiofficial13@gmail.com';
  v_expected_project_ref constant text := 'jvtgnxseilkavwqulbcc';
  -- Prefilled for the linked demo project. Verify the SQL Editor project
  -- selector shows this exact ref before running; SQL Editor does not expose
  -- its connected project ref as a SQL value.
  v_confirmed_project_ref constant text := 'jvtgnxseilkavwqulbcc';
  v_confirmation constant text := 'BOOTSTRAP_FIRST_SUPERADMIN:jvtgnxseilkavwqulbcc:teemiofficial13@gmail.com';
  v_target_id uuid;
  v_match_count bigint;
  v_superadmin_count bigint;
BEGIN
  IF current_database() IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION 'Refusing bootstrap: connected database is %, expected postgres.', current_database();
  END IF;

  IF v_confirmed_project_ref IS DISTINCT FROM v_expected_project_ref THEN
    RAISE EXCEPTION 'Refusing bootstrap: verify the selected Supabase project, then enter its project ref in v_confirmed_project_ref.';
  END IF;
  IF v_confirmation IS DISTINCT FROM (
    'BOOTSTRAP_FIRST_SUPERADMIN:' || v_expected_project_ref || ':' || v_target_email
  ) THEN
    RAISE EXCEPTION 'Refusing bootstrap: set v_confirmation to the exact phrase shown in the script comment.';
  END IF;

  LOCK TABLE public.user_roles IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*) INTO v_match_count
  FROM auth.users
  WHERE lower(email) = lower(v_target_email);

  IF v_match_count <> 1 THEN
    RAISE EXCEPTION 'Refusing bootstrap: expected exactly one auth user for %, found %.',
      v_target_email, v_match_count;
  END IF;

  SELECT id INTO v_target_id
  FROM auth.users
  WHERE lower(email) = lower(v_target_email);

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users AS u
    JOIN public.profiles AS p ON p.id = u.id
    WHERE u.id = v_target_id
      AND u.email_confirmed_at IS NOT NULL
      AND p.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Refusing bootstrap: target account must have a confirmed email and an active profile.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = v_target_id
      AND role = 'superadmin'
      AND scope_type = 'platform'
      AND scope_id IS NULL
  ) THEN
    RAISE NOTICE 'The target account is already a platform superadmin; no change made.';
    RETURN;
  END IF;

  SELECT count(*) INTO v_superadmin_count
  FROM public.user_roles
  WHERE role = 'superadmin'
    AND scope_type = 'platform'
    AND scope_id IS NULL;

  IF v_superadmin_count <> 0 THEN
    RAISE EXCEPTION 'Refusing bootstrap: found % existing platform superadmin(s). Use the audited Admin access screen.',
      v_superadmin_count;
  END IF;

  INSERT INTO public.user_roles (user_id, role, scope_type, scope_id)
  VALUES (v_target_id, 'superadmin', 'platform', NULL);

  RAISE NOTICE 'Granted the first platform superadmin role to % (user id %). Sign out and back in to refresh the account session.',
    v_target_email, v_target_id;
END;
$bootstrap_superadmin$;

COMMIT;

SELECT u.id, u.email, p.status, ur.role, ur.scope_type
FROM auth.users AS u
JOIN public.profiles AS p ON p.id = u.id
JOIN public.user_roles AS ur ON ur.user_id = u.id
WHERE lower(u.email) = lower('teemiofficial13@gmail.com')
  AND ur.role = 'superadmin'
  AND ur.scope_type = 'platform'
  AND ur.scope_id IS NULL;
