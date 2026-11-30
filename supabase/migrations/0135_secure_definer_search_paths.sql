-- Keep app-owned SECURITY DEFINER functions from resolving caller-created
-- temporary relations ahead of their trusted application schemas. PostgreSQL
-- implicitly checks pg_temp first unless it is explicitly placed last.
-- Preserve each function's configured schemas (commonly public and extensions),
-- while making the system catalog first and pg_temp last.
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated, service_role;

DO $revoke_extensions$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    EXECUTE 'REVOKE CREATE ON SCHEMA extensions FROM PUBLIC, anon, authenticated, service_role';
  END IF;
END;
$revoke_extensions$;

DO $migration$
DECLARE
  v_function record;
  v_existing_path text;
  v_safe_path text;
BEGIN
  FOR v_function IN
    SELECT p.oid::regprocedure AS signature,
           p.prokind AS object_kind,
           COALESCE(
             (SELECT substring(config_item FROM length('search_path=') + 1)
              FROM unnest(p.proconfig) AS config(config_item)
              WHERE config_item LIKE 'search_path=%'
              LIMIT 1),
             'public, extensions'
           ) AS configured_path
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.prokind IN ('f', 'p')
      -- Extension-owned functions are controlled by their extension scripts.
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend AS d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.refclassid = 'pg_extension'::regclass
          AND d.deptype = 'e'
      )
  LOOP
    SELECT string_agg(btrim(schema_name), ', ' ORDER BY ordinal)
    INTO v_existing_path
    FROM regexp_split_to_table(v_function.configured_path, ',')
         WITH ORDINALITY AS configured(schema_name, ordinal)
    WHERE lower(btrim(schema_name)) NOT IN ('pg_catalog', 'pg_temp');

    IF v_existing_path IS NULL THEN
      v_existing_path := 'public, extensions';
    END IF;

    v_safe_path := 'pg_catalog, ' || v_existing_path || ', pg_temp';
    EXECUTE format(
      'ALTER %s %s SET search_path = %s',
      CASE WHEN v_function.object_kind = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END,
      v_function.signature,
      v_safe_path
    );
  END LOOP;
END;
$migration$;
