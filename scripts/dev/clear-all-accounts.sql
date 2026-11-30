-- Permanently remove every account and its related application records.
--
-- Supabase SQL Editor version. This file contains SQL only; do not use psql
-- commands such as \set, \if, or \echo here.
--
-- Configured to delete all accounts and related rows from the locally linked
-- demo project. Verify the Supabase project selector and review the preview
-- output before running. Set execute_cleanup to false for preview-only mode.
--
-- This targets every auth.users row and discovers related auth/public rows
-- through foreign keys. It also includes known non-FK account records
-- (customer/vendor/rider ledger accounts, related transactions, dispatch logs,
-- and email-address records). It preserves global fee settings, clearing only
-- updated_by. Admin audit history is removed, with its delete trigger disabled
-- only inside the transaction and restored before commit. Storage objects live
-- outside Postgres and are not removed here.
--
-- The project ref is a manual confirmation because SQL Editor does not expose
-- the connected project host as a psql variable. Verify the selected project
-- in Supabase before setting execute_cleanup to true.

BEGIN;

CREATE TEMP TABLE IF NOT EXISTS cleanup_settings (
  execute_cleanup boolean NOT NULL,
  expected_database text NOT NULL,
  expected_project_ref text NOT NULL,
  confirmation text NOT NULL
) ON COMMIT PRESERVE ROWS;
TRUNCATE TABLE cleanup_settings;
INSERT INTO cleanup_settings VALUES (
  true,
  'postgres',
  'jvtgnxseilkavwqulbcc',
  'DELETE_ALL_ACCOUNTS_AND_DATA:jvtgnxseilkavwqulbcc'
);

-- Prevent auth identities changing while the account graph is collected.
-- Other tables are locked below after identifying the exact rows to purge;
-- this avoids Supabase/PostGIS-owned tables unrelated to account data.
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;


CREATE TEMP TABLE IF NOT EXISTS cleanup_account_rows (
  table_oid oid NOT NULL,
  row_tid tid NOT NULL,
  PRIMARY KEY (table_oid, row_tid)
) ON COMMIT PRESERVE ROWS;
TRUNCATE TABLE cleanup_account_rows;

-- All identities, including rows with NULL email addresses.
INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT tableoid, ctid FROM auth.users;

SELECT count(*) AS accounts_to_remove FROM auth.users;
SELECT id, email FROM auth.users ORDER BY email NULLS LAST, id;

-- accounts.owner_id is polymorphic rather than protected by a foreign key.
-- Include customer, vendor, and rider wallet/ledger accounts, but preserve
-- platform-owned accounts. Customer accounts exist in newer schema versions.
INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT a.tableoid, a.ctid
FROM public.accounts AS a
WHERE (a.owner_type = 'customer' AND EXISTS (
         SELECT 1 FROM auth.users AS u WHERE u.id = a.owner_id
       ))
   OR (a.owner_type = 'vendor' AND EXISTS (
         SELECT 1 FROM public.vendors AS v WHERE v.id = a.owner_id
       ))
   OR (a.owner_type = 'rider' AND EXISTS (
         SELECT 1 FROM public.riders AS r WHERE r.user_id = a.owner_id
       ))
ON CONFLICT DO NOTHING;

-- Payout and wallet transactions may have no order_id; link them through the
-- non-FK ledger account relationship as well.
INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT t.tableoid, t.ctid
FROM public.transactions AS t
WHERE EXISTS (
  SELECT 1
  FROM public.ledger_entries AS le
  JOIN public.accounts AS a ON a.id = le.account_id
  JOIN cleanup_account_rows AS target_account
    ON target_account.table_oid = a.tableoid
   AND target_account.row_tid = a.ctid
  WHERE le.transaction_id = t.id
)
ON CONFLICT DO NOTHING;

-- These tables intentionally have no FK for operational/logging reasons.
-- All their rows belong to the demo account/order activity being cleared.
INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT tableoid, ctid FROM public.dispatch_events
ON CONFLICT DO NOTHING;

INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT tableoid, ctid FROM public.rider_offer_responses
ON CONFLICT DO NOTHING;

-- Match email-only records to every account before removing the auth rows.
INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT outbox.tableoid, outbox.ctid
FROM public.message_outbox AS outbox
WHERE lower(coalesce(outbox.to_address, '')) IN (
  SELECT lower(u.email) FROM auth.users AS u WHERE u.email IS NOT NULL
)
ON CONFLICT DO NOTHING;

INSERT INTO cleanup_account_rows (table_oid, row_tid)
SELECT subscriber.tableoid, subscriber.ctid
FROM public.launch_subscribers AS subscriber
WHERE lower(subscriber.email) IN (
  SELECT lower(u.email) FROM auth.users AS u WHERE u.email IS NOT NULL
)
ON CONFLICT DO NOTHING;

-- Walk every declared FK from a targeted row to its dependent rows. This
-- includes profile, cart/order, vendor catalog, rider, wallet, consent,
-- notification, payment, withdrawal, and admin-audit records.
DO $closure$
DECLARE
  v_fk record;
  v_join text;
  v_added integer;
  v_total_added integer;
BEGIN
  LOOP
    v_total_added := 0;

    FOR v_fk IN
      SELECT con.conrelid AS child_oid,
             con.confrelid AS parent_oid,
             con.conkey AS child_keys,
             con.confkey AS parent_keys,
             child_ns.nspname AS child_schema,
             child.relname AS child_table,
             parent_ns.nspname AS parent_schema,
             parent.relname AS parent_table
      FROM pg_constraint AS con
      JOIN pg_class AS child ON child.oid = con.conrelid
      JOIN pg_namespace AS child_ns ON child_ns.oid = child.relnamespace
      JOIN pg_class AS parent ON parent.oid = con.confrelid
      JOIN pg_namespace AS parent_ns ON parent_ns.oid = parent.relnamespace
      WHERE con.contype = 'f'
        AND con.conparentid = 0
        AND child_ns.nspname IN ('auth', 'public')
        AND parent_ns.nspname IN ('auth', 'public')
    LOOP
      SELECT string_agg(
               format('c.%I = p.%I', child_col.attname, parent_col.attname),
               ' AND ' ORDER BY child_key.ordinality
             )
      INTO v_join
      FROM unnest(v_fk.child_keys) WITH ORDINALITY AS child_key(attnum, ordinality)
      JOIN unnest(v_fk.parent_keys) WITH ORDINALITY AS parent_key(attnum, ordinality)
        USING (ordinality)
      JOIN pg_attribute AS child_col
        ON child_col.attrelid = v_fk.child_oid
       AND child_col.attnum = child_key.attnum
      JOIN pg_attribute AS parent_col
        ON parent_col.attrelid = v_fk.parent_oid
       AND parent_col.attnum = parent_key.attnum;

      EXECUTE format(
        'INSERT INTO cleanup_account_rows (table_oid, row_tid) '
        'SELECT c.tableoid, c.ctid '
        'FROM %I.%I AS c '
        'JOIN %I.%I AS p ON %s '
        'JOIN cleanup_account_rows AS parent_target '
          'ON parent_target.table_oid = p.tableoid '
         'AND parent_target.row_tid = p.ctid '
        'ON CONFLICT DO NOTHING',
        v_fk.child_schema, v_fk.child_table,
        v_fk.parent_schema, v_fk.parent_table,
        v_join
      );
      GET DIAGNOSTICS v_added = ROW_COUNT;
      v_total_added := v_total_added + v_added;
    END LOOP;

    EXIT WHEN v_total_added = 0;
  END LOOP;
END;
$closure$;

-- Lock only application/auth tables that actually contain rows in the purge
-- set. In particular, do not lock extension-owned tables such as
-- public.spatial_ref_sys, which SQL Editor does not own.
DO $locks$
DECLARE
  v_table record;
BEGIN
  FOR v_table IN
    SELECT DISTINCT n.nspname AS schema_name, c.relname AS table_name
    FROM cleanup_account_rows AS target
    JOIN pg_class AS c ON c.oid = target.table_oid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('auth', 'public')
      AND c.relkind IN ('r', 'p')
    ORDER BY n.nspname, c.relname
  LOOP
    EXECUTE format('LOCK TABLE %I.%I IN SHARE ROW EXCLUSIVE MODE',
      v_table.schema_name, v_table.table_name);
  END LOOP;
END;
$locks$;

SELECT n.nspname || '.' || c.relname AS related_table, count(*) AS rows_to_remove
FROM cleanup_account_rows AS target
JOIN pg_class AS c ON c.oid = target.table_oid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
GROUP BY n.nspname, c.relname
ORDER BY n.nspname, c.relname;

DO $cleanup$
DECLARE
  v_execute_cleanup boolean;
  v_expected_database text;
  v_expected_project_ref text;
  v_confirmation text;
  v_account_count bigint;
BEGIN
  SELECT execute_cleanup, expected_database, expected_project_ref, confirmation
  INTO v_execute_cleanup, v_expected_database, v_expected_project_ref, v_confirmation
  FROM cleanup_settings;

  IF v_execute_cleanup IS TRUE THEN
    IF v_expected_project_ref !~ '^[a-z0-9]{20}$' THEN
      RAISE EXCEPTION 'Refusing purge: enter the sandbox project ref (20 lowercase letters/numbers) in cleanup_settings.';
    END IF;
    IF v_confirmation IS DISTINCT FROM ('DELETE_ALL_ACCOUNTS_AND_DATA:' || v_expected_project_ref) THEN
      RAISE EXCEPTION 'Refusing purge: confirmation must exactly match DELETE_ALL_ACCOUNTS_AND_DATA:<project-ref>.';
    END IF;
    IF v_expected_database = '' OR current_database() IS DISTINCT FROM v_expected_database THEN
      RAISE EXCEPTION 'Refusing purge: connected database is %, expected database is %.',
        current_database(), coalesce(v_expected_database, '<missing>');
    END IF;

    SELECT count(*) INTO v_account_count FROM auth.users;
    IF v_account_count = 0 THEN
      RAISE EXCEPTION 'No auth accounts exist; refusing to run an empty purge.';
    END IF;

    UPDATE public.platform_settings
    SET updated_by = NULL
    WHERE updated_by IS NOT NULL;

    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'public.admin_audit_log'::regclass
        AND tgname = 'admin_audit_log_no_update_delete'
        AND tgenabled = 'O'
    ) THEN
      RAISE EXCEPTION 'Expected enabled admin audit delete guard was not found; no data was removed.';
    END IF;

    ALTER TABLE public.admin_audit_log DISABLE TRIGGER admin_audit_log_no_update_delete;
    PERFORM set_config('kiakia.dispatch_events_purge', 'on', true);

    EXECUTE $purge_command$  DO $purge$
  DECLARE
    v_table record;
    v_fk record;
    v_join text;
    v_blocked boolean;
    v_deleted bigint;
    v_progress bigint;
    v_remaining bigint;
    v_leftovers text := '';
  BEGIN
    LOOP
      v_progress := 0;

      FOR v_table IN
        SELECT DISTINCT target.table_oid,
               n.nspname AS schema_name,
               c.relname AS table_name
        FROM cleanup_account_rows AS target
        JOIN pg_class AS c ON c.oid = target.table_oid
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        ORDER BY n.nspname, c.relname
      LOOP
        v_blocked := false;

        -- Delete every related child row before its parent, including rows
        -- whose FK action is CASCADE or SET NULL. This preserves the exact
        -- target set and prevents SET NULL from moving a row's ctid.
        FOR v_fk IN
          SELECT con.conrelid AS child_oid,
                 con.confrelid AS parent_oid,
                 con.conkey AS child_keys,
                 con.confkey AS parent_keys,
                 child_ns.nspname AS child_schema,
                 child.relname AS child_table,
                 parent_ns.nspname AS parent_schema,
                 parent.relname AS parent_table
          FROM pg_constraint AS con
          JOIN pg_class AS child ON child.oid = con.conrelid
          JOIN pg_namespace AS child_ns ON child_ns.oid = child.relnamespace
          JOIN pg_class AS parent ON parent.oid = con.confrelid
          JOIN pg_namespace AS parent_ns ON parent_ns.oid = parent.relnamespace
          WHERE con.contype = 'f'
            AND con.conparentid = 0
            AND child_ns.nspname IN ('auth', 'public')
            AND parent_ns.nspname IN ('auth', 'public')
        LOOP
          SELECT string_agg(
                   format('c.%I = p.%I', child_col.attname, parent_col.attname),
                   ' AND ' ORDER BY child_key.ordinality
                 )
          INTO v_join
          FROM unnest(v_fk.child_keys) WITH ORDINALITY AS child_key(attnum, ordinality)
          JOIN unnest(v_fk.parent_keys) WITH ORDINALITY AS parent_key(attnum, ordinality)
            USING (ordinality)
          JOIN pg_attribute AS child_col
            ON child_col.attrelid = v_fk.child_oid
           AND child_col.attnum = child_key.attnum
          JOIN pg_attribute AS parent_col
            ON parent_col.attrelid = v_fk.parent_oid
           AND parent_col.attnum = parent_key.attnum;

          EXECUTE format(
            'SELECT EXISTS ('
            'SELECT 1 FROM %I.%I AS c '
            'JOIN %I.%I AS p ON %s '
            'JOIN cleanup_account_rows AS child_target '
              'ON child_target.table_oid = c.tableoid AND child_target.row_tid = c.ctid '
            'JOIN cleanup_account_rows AS parent_target '
              'ON parent_target.table_oid = p.tableoid AND parent_target.row_tid = p.ctid '
            'WHERE parent_target.table_oid = $1)',
            v_fk.child_schema, v_fk.child_table,
            v_fk.parent_schema, v_fk.parent_table,
            v_join
          ) INTO v_blocked USING v_table.table_oid;

          IF v_blocked THEN
            EXIT;
          END IF;
        END LOOP;

        IF NOT v_blocked THEN
          EXECUTE format(
            'DELETE FROM %I.%I AS row_to_delete '
            'USING cleanup_account_rows AS target '
            'WHERE target.table_oid = row_to_delete.tableoid '
            'AND target.row_tid = row_to_delete.ctid',
            v_table.schema_name, v_table.table_name
          );
          GET DIAGNOSTICS v_deleted = ROW_COUNT;
          v_progress := v_progress + v_deleted;
        END IF;
      END LOOP;

      EXIT WHEN v_progress = 0;
    END LOOP;

    FOR v_table IN
      SELECT DISTINCT target.table_oid,
             n.nspname AS schema_name,
             c.relname AS table_name
      FROM cleanup_account_rows AS target
      JOIN pg_class AS c ON c.oid = target.table_oid
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      ORDER BY n.nspname, c.relname
    LOOP
      EXECUTE format(
        'SELECT count(*) FROM %I.%I AS current_row '
        'JOIN cleanup_account_rows AS target '
        'ON target.table_oid = current_row.tableoid '
        'AND target.row_tid = current_row.ctid',
        v_table.schema_name, v_table.table_name
      ) INTO v_remaining;

      IF v_remaining > 0 THEN
        v_leftovers := v_leftovers || format(
          E'\n- %I.%I: %s row(s)',
          v_table.schema_name, v_table.table_name, v_remaining
        );
      END IF;
    END LOOP;

    IF v_leftovers <> '' THEN
      RAISE EXCEPTION E'Purge stopped with related rows still present (likely a restrictive FK cycle); transaction will roll back:%',
        v_leftovers;
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users) THEN
      RAISE EXCEPTION 'Purge did not remove every auth account; transaction will roll back.';
    END IF;
  END;
  $purge$;
    $purge_command$;

    ALTER TABLE public.admin_audit_log ENABLE TRIGGER admin_audit_log_no_update_delete;
    PERFORM set_config('kiakia.dispatch_events_purge', 'off', true);
    RAISE NOTICE 'All auth accounts and related database records were removed.';
  ELSE
    RAISE NOTICE 'Dry run only. Review the account list and related row counts above. No application records were deleted.';
  END IF;
END;
$cleanup$;

COMMIT;
