# Settlement Phase 3 — Verification and release readiness

**Date:** 2026-12-07
**Audience:** authorized business administrator, finance, security and integration teams
**Assessment:** **NO-GO.** Real-money settlement remains disabled. Database integration and current E2E jobs have not executed for this implementation.

## Actual verification results

| Check | Result | Evidence |
|---|---|---|
| Web unit/regression suite | **Passed:** 67 files, 781 tests | Rerun in this verification pass; not database-backed. |
| Rider unit/regression suite | **Passed:** 13 suites, 184 tests | Earlier Jest run in `kiakia-rider`; not a simulator or database E2E run. |
| Web typecheck and focused E2E lint | **Passed** | Includes the updated full-cycle spec; neither executes it against Supabase. |
| Node syntax and workflow YAML checks | **Passed** | Helper/concurrency files parsed; GitHub workflow YAML parsed. These are static checks only. |
| `simulated_settlements.sql` | **Not run:** 35 planned, 0 executed | No pgTAP output exists for this suite. |
| `scheduled_settlements.sql` | **Not run:** 35 planned, 0 executed | No pgTAP output exists for this suite. |
| Settlement concurrency scenario `s17` | **Not run against PostgreSQL** | `node --check` had previously confirmed only that the script parses. |
| Full clean migration replay | **Not run** | No isolated Postgres service/container was available. |
| Updated browser settlement E2E | **Not run** | The flow is added to the existing full-cycle spec and its CI job, but needs the isolated stack. |
| Rider Expo UI E2E | **Not run / not configured** | The shared full-cycle flow exercises rider-authenticated APIs used by the app, not a rendered native screen. |

No database assertions or current settlement E2E results are counted as passing. The first Vitest attempt was denied by the restricted sandbox when esbuild read workspace dependencies; the retry with test-run access completed with 781 passing tests. No production database, payment settings or real beneficiary records were accessed.

## npm EACCES and isolated runner

The original stack script invoked `npx -y supabase@2.121.0`. Its registry request failed with `EACCES`; npm then also failed to write its log under the protected user cache. This repository already has a Supabase CLI binary pinned by `pnpm-lock.yaml`. Invoking it through `pnpm exec` avoids the `npx` fetch. The binary's first launch also attempted a telemetry write under the protected user profile; `SUPABASE_TELEMETRY_DISABLED=1` allowed `pnpm exec supabase --version` to succeed.

The stack helper now resolves `supabase` from pnpm's PATH and disables CLI telemetry for its own child processes. On retry, `supabase start` reached the runtime check and stopped with `docker: command not found` (Podman was not installed either). There is no local PostgreSQL service/client. The failed startup created no running stack and touched no production service.

The repository has an isolated GitHub Actions runner recipe. Historical run [47496499243](https://github.com/Teemi2106/Kiakia/actions/runs/47496499243) did start its throwaway stack and execute the dispatch concurrency harness, but its pgTAP job stopped before assertions because CLI `latest` rejected `[inbucket]`; its old harness run failed scenario 15. That run predates settlement migrations 0137/0138, the two settlement suites and `s17`, so it provides no settlement result. The local changes pin CI to Supabase CLI 2.121.0, use the supported `[local_smtp]` config, list migrations after a fresh stack start, run all root pgTAP suites, run settlement scenario 17 in its own stack, and run the full-cycle browser tests. These new jobs still need a reviewed push/PR to run on GitHub Actions.

Reproduction instructions are in [the full-cycle E2E README](../apps/web/e2e/README.md). All database commands target the disposable local stack or the clean GitHub runner; never substitute production.

## Migration integrity

- The migration folder has 137 SQL migrations spanning `0001` to `0138`; `0127` is the sole filename gap.
- Restored migrations `0126` and `0128`–`0136` match the local and remote `sandbox` Git blobs. Migration `0136_validate_payment_capture_receipt.sql` is retained.
- `0127` is absent from `main`, `sandbox`, `origin/main`, `origin/sandbox` and Git history. There is no evidence that its absence is intentional; treat it as unresolved. No placeholder was created.
- There is no ordered migration manifest in `supabase/config.toml`; applied versions are recorded in `supabase_migrations.schema_migrations`.
- A clean `supabase start` plus `supabase migration list --local` and a successful pgTAP job are now part of the CI recipe, but have not run against the current changes.

See [migration discrepancy findings](settlement-migration-findings.md) for branch history and the receipt-validation/payment-capture safeguards.

## Current E2E coverage and its limit

The full-cycle test now drives vendor payout-profile save/demo verification through the vendor earnings page, creates and transitions previews through the admin monitoring page, checks the rider's authenticated settlement/schedule/notification data paths, confirms notifications are simulation-only, replays a run date to check idempotency, compares ledger balances and payout records before/after, and checks a local Monnify mock for disbursement attempts. Its rider API calls match the Expo app's signed-in RPC/query path. The Expo screen itself is not launched; native UI verification and broader cases with multiple vendors/riders, reassigned/cancelled orders and settlement exceptions remain outstanding.

## Deployment and verification order

1. Keep all real-money code paths and payout schedules disabled. Do not change production payment configuration.
2. Resolve the 0127 history question with the branch/deployment owner. Do not manufacture a migration.
3. Run CI against a clean throwaway Supabase stack. Preserve the migration list, both pgTAP suite outputs (70 planned assertions), scenario 17 output and browser report as release evidence.
4. Add/run Expo emulator or device UI coverage connected only to the same isolated database. Extend E2E fixtures to multiple vendors/riders, reassignment, cancellation, refund, reconciliation exceptions, schedule pause/resume, and balances/history/notification agreement.
5. After test evidence passes, deploy the reviewed migration/code pair to non-production staging with schedules disabled. Reconcile preview allocations against ledger source credits and monitor queue claims, recovery, duplicates, unallocated balances and exceptions.
6. Obtain finance, security and operations approval for policies, beneficiary verification, monitoring ownership, reconciliation and incident handling before any separate real-money implementation is proposed.

## Remaining blockers and business decisions

- No local Docker/Podman runtime. The isolated CI workflow is prepared but its current changes have not run on the hosted runner.
- Zero of the 70 settlement pgTAP assertions and zero actual settlement concurrency tests have executed.
- No current full-cycle database E2E result; no rendered rider Expo screen test.
- Migration 0127 intent remains unresolved.
- Finance must approve schedule/cutoff, limits, fees, reserves, holds, account-change controls, exception ownership/retries and reconciliation sign-off.
- A separate future Monnify project still needs provider disbursement approval, funding/limits, static egress allowlisting, approved beneficiary Name Enquiry and identity procedures, callback/signature contract confirmation, sandbox test access, security review and reconciliation controls. See [Monnify integration readiness](monnify-integration-readiness.md).

**Go-live decision:** not ready. Static checks and prior unit tests do not replace the blocked database and end-to-end evidence. Real-money functionality stays disabled.
