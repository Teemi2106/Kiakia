-- Regression checks for SECURITY DEFINER temp-object shadowing hardening.
BEGIN;
SELECT plan(3);

SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_namespace AS n
    CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS roles(role_name)
    WHERE n.nspname IN ('public', 'extensions')
      AND has_schema_privilege(roles.role_name::name, n.oid, 'create')
  ),
  'API roles cannot add objects to public or extensions schemas'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend AS d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.refclassid = 'pg_extension'::regclass
          AND d.deptype = 'e'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS config(config_item)
        WHERE config_item LIKE 'search_path=pg_catalog,%'
          AND config_item ~ ',[[:space:]]*pg_temp[[:space:]]*$'
      )
  ),
  'application SECURITY DEFINER functions put pg_catalog first and pg_temp last'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_proc AS p
    WHERE p.oid = 'public.check_wallet_hold_not_negative()'::regprocedure
      AND p.prosecdef
      AND EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS config(config_item)
        WHERE config_item LIKE 'search_path=pg_catalog,%'
          AND config_item ~ ',[[:space:]]*pg_temp[[:space:]]*$'
      )
  ),
  'the deferred wallet-hold ledger guard uses owner privileges at commit'
);

SELECT * FROM finish();
ROLLBACK;
