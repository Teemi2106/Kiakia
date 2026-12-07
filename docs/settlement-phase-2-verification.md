# Settlement phase 2 verification

## Database tests

Both pgTAP files declare 35 assertions: `supabase/tests/simulated_settlements.sql` and `supabase/tests/scheduled_settlements.sql`. The scheduled suite covers timezone scheduling, independent vendor/rider policies, beneficiary isolation, refund exclusion, duplicate run/allocation prevention, pause/resume, notifications, reversals, reconciliation and interrupted-run recovery.

**Neither suite was executed.** `pnpm exec supabase test db` was attempted. With CLI telemetry disabled it reached the local database connection step and failed because no local Postgres server was listening. Docker, Podman and `psql` are unavailable here. The added multi-connection scenario in `supabase/tests/concurrency/scenarios/s17_settlements.mjs` passes `node --check`, but its database race has not been run. Do not treat these assertions as passing until they run against the isolated e2e database.

## Application regression checks

- Web TypeScript check: passed.
- Web production build: passed.
- Web Vitest with a 20-second per-test ceiling: **67 files, 781 tests passed**. The default 5-second run timed out once in the existing proxy cookie handoff test while the host was under load; that test passed alone and in the final full run.
- Rider TypeScript check: passed.
- Rider Jest before adding the Lagos formatter: **13 suites, 182 tests passed**. The updated format suite then passed separately: **41 tests**, including the new Africa/Lagos timestamp assertions.
- Rider full ESLint (`pnpm lint`): passed.
- Web ESLint: reports **6 errors and 15 warnings**, all existing errors outside settlement files (auth cooldown, customer search/menu state, greeting randomness and marketing timing). They were left unchanged because changing those effects could alter current behavior. Settlement files produced no lint errors.
- `node --check` for the new concurrency scenario and `git diff --check`: passed.

## Deployment status

The restored migrations and new scheduler migration are present in the checkout but have not been applied to a database. Real-money transfers remain disabled; no test or scheduled worker call sent money or wrote payout debits.
