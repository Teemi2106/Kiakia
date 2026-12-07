# Settlement migration and payment safeguard findings

## Why the migration number differed

The checked-out `main` branch was at `ac5d705` and its migration files ended at `0125` before the settlement work already in progress. The local `sandbox` branch was at `733c83f`; it contains the payment security commits `82ff8aa` (receipt validation before capture) and `2bfb4b5` (block live Monnify calls in preview). Those commits are not ancestors of `main`, so the reference to migration `0136` described a different branch history, not a migration applied after `0125` on this checkout.

The sandbox branch has `0126` and `0128` through `0136`; neither branch has a `0127` migration. The restored `0126`, `0128`–`0136` files were compared to the sandbox blobs; each hash matches. In particular, `0136_validate_payment_capture_receipt.sql` matches exactly. These files were restored additively; no existing migration was overwritten. There is no separately maintained ordered migration manifest in `supabase/config.toml`; Supabase uses the numbered SQL filenames and records applied versions in `supabase_migrations.schema_migrations`. `seed.sql` and `test_helpers_shim.sql` are seed inputs, not a migration manifest.

### Migration 0127 status

The checkout contains 137 migration files numbered from `0001` through `0138`, with `0127` as the only filename gap. No `0127` file or migration history entry was found on `main`, `sandbox`, `origin/main`, or `origin/sandbox`, and Git history has no `0127` migration change. There is no evidence that the gap was intentionally reserved. Treat its intent as **unresolved**, not as an approved no-op; do not invent or backfill a migration at that version without repository/deployment-owner evidence.

## Safeguards found and restored

- Migration `0117` supplies the internal provider-capture path. Migration `0136` wraps it with receipt checks for expected payment references, NGN currency, exact Kobo amount, provider transaction reference and accepted receipt states, and removes direct `service_role` execution of the internal helper.
- `apps/web/src/lib/monnify-environment.ts` blocks live Monnify calls in preview environments. The order return path and `monnify-webhook` also require server-verified receipts before capture. The webhook checks the raw-body signature, verifies the transaction with Monnify, validates the receipt, and calls the idempotent capture RPC.
- The existing payment protections were retained. The migration chain now includes additive `0137_simulated_settlements.sql` and `0138_scheduled_settlements.sql`; the latter only creates simulation records and does not debit ledger accounts or call Monnify.

## Verification limit

Git history and migration files were inspected, but no database was available to query `supabase_migrations.schema_migrations`. This environment has no Docker, Podman or `psql` executable. The first Supabase CLI attempt hit a sandbox permission error while writing telemetry outside the workspace; retrying with telemetry disabled reached the database connection step, then failed because no local Postgres server was listening. Therefore the restored migrations have **not** been applied or verified against a live/local database in this pass. Apply them first to an isolated database, then confirm the migration versions and run the pgTAP suites before promoting them.

Phase 3 rechecked the restored migration hashes against both local and remote `sandbox` refs: the ten restored migrations (`0126`, `0128`-`0136`) match. Local `npx` failed to fetch the CLI because registry access and npm-cache writes were denied. The workspace-pinned CLI runs through `pnpm exec` with telemetry disabled, then stops because Docker and Podman are unavailable. The CI pgTAP recipe was also updated to use CLI 2.121.0 and `[local_smtp]`. A clean migration replay and migration-history query remain unverified until the updated isolated CI job runs.
