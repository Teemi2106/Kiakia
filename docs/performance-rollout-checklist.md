# Kiakia performance rollout checklist

## Release contents

- No new production package dependencies or required environment variables were added by the performance work.
- The payment-integrity release adds the forward-only migration `0136_validate_payment_capture_receipt.sql` and updates the `monnify-webhook` Edge Function. The application and function need that migration before payment testing; the performance work itself adds no database schema changes.
- `KIAKIA_PERF_DIAGNOSTICS=1` is an optional, temporary diagnostic setting. It emits low-cardinality `kiakia_perf` server logs; the proxy also adds `X-Kiakia-Request-Id` and `Server-Timing` response headers. Leave it unset unless investigating latency.
- Customer fonts are local WOFF2 assets. See `apps/web/src/app/fonts/FONT-LICENSES.txt` for attribution and SIL Open Font License terms.
- Public browse persistence now uses schema/key v2. On first load, the new client removes the v1 public-browse envelope, which could contain exact vendor coordinates. It writes only coordinate-scrubbed public browse data afterward. The existing query-key namespace remains v1; this is a local-storage envelope change, not a server/API change.
- The service worker stores only same-origin, immutable, hashed `/_next/static/` scripts, styles, and fonts, with a 160-entry cap. It never caches HTML, RSC payloads, APIs, customer/account data, cart or checkout responses. It claims pages after activation and deletes older `kiakia-static-*` cache names. It does not call `skipWaiting`, so an already open session finishes on its current worker before an update activates.

## Before rollout

- [ ] Review the release diff and ensure the six local font files and `FONT-LICENSES.txt` ship together.
- [ ] Run the release checks from the repository root:

  ```bash
  pnpm --filter web typecheck
  pnpm --filter web lint
  pnpm --filter web test
  pnpm --filter web build
  pnpm --filter web e2e:fixture-performance
  ```

- [ ] Run the database-backed browse and order flows on an isolated local Supabase stack (instructions below).
- [ ] Confirm the production build serves `/sw.js` with the intended worker code and that deployed `/_next/static/` files are retained during the rollback window.
- [ ] Capture a production baseline for browse endpoint errors and p50/p95 latency, plus real-user LCP, INP, and CLS if the site's approved analytics setup collects them. Fixture browser results are not a production backend baseline.

## Environment, dependencies, and database

- Required environment variables added by this performance work: none. The existing web app still requires the Preview deployment to have its normal Supabase and Monnify configuration; see **Preview environment configuration** below.
- Optional diagnostics: set `KIAKIA_PERF_DIAGNOSTICS=1` only while collecting a short diagnostic sample; turn it off afterward.
- New runtime or development dependencies: none. The fixture suite uses the existing Playwright installation.
- Database migration for this combined release: `supabase/migrations/0136_validate_payment_capture_receipt.sql`. Apply it only to the verified sandbox project after the isolated database-backed cycle passes. No seed data should be sent to a hosted project.

### Deployment boundaries and order

The repository does not automatically deploy Supabase changes. `.github/workflows/ci.yml` runs checks on `main` pushes and pull requests; it has no deployment job for database migrations or Edge Functions. Vercel may create a Preview deployment for a push to `sandbox` only if the Vercel Git project is connected and configured for that branch. A Vercel build does not apply Supabase migrations or deploy Edge Functions.

Keep payment processing limited to Monnify sandbox credentials while the migration and payment cycle are unverified. The web API client now blocks Monnify requests on Vercel Preview deployments and the `sandbox` branch unless `MONNIFY_BASE_URL` is exactly the HTTPS sandbox host. Before enabling sandbox checkout, run the isolated local cycle in **Local database-backed verification**. Then confirm the dedicated sandbox Supabase project reference in the authorized dashboard and use that exact reference below. Stop if the dry run shows a target other than that project or any pending migration other than `0136_validate_payment_capture_receipt.sql`:

```powershell
$sandboxProjectRef = "<SANDBOX_PROJECT_REF>"
npx -y supabase@latest login
npx -y supabase@latest db push --dry-run --remote=$sandboxProjectRef
npx -y supabase@latest db push --remote=$sandboxProjectRef
npx -y supabase@latest functions deploy monnify-webhook --remote=$sandboxProjectRef
```

The CLI must be authenticated with the Supabase account authorized for the sandbox project. Review the dry-run target and migration list before running the applying command; do not add `--include-seed`. Apply the database migration first, deploy `monnify-webhook` second, then redeploy or wait for the Vercel Preview app. Do not run these commands with a production project reference. Verify Preview environment variables point to the same dedicated Supabase project and Monnify sandbox before testing checkout.

### Preview environment configuration

Set these in Vercel's **Preview** environment for the `sandbox` branch, using values from the dedicated staging projects only:

| Variable | Requirement | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Required | Dedicated staging Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required | Public/publishable key for that same staging project. |
| `SUPABASE_SERVICE_ROLE_KEY` | Required secret | Server-side only. Never use a `NEXT_PUBLIC_` name or a production key. |
| `MONNIFY_API_KEY` | Required secret | Sandbox payment account only. |
| `MONNIFY_API_SECRET` | Required secret | Server-side sandbox secret only. |
| `MONNIFY_CONTRACT_CODE` | Required | Sandbox contract. |
| `MONNIFY_BASE_URL` | Required | Monnify sandbox API endpoint. |
| `NEXT_PUBLIC_SITE_URL` | Set explicitly | Use the verified sandbox origin; the app's local default is `http://localhost:3000`. |

`MONNIFY_REDIRECT_BASE_URL` is an optional public staging-origin override. Mapbox, Geoapify, VAPID, unsubscribe, and Google site-verification variables are optional; the related map, geocoding, push, unsubscribe, or verification features may be unavailable without them. Never copy Production variables into Preview. Vercel applies variable changes to new deployments, so redeploy after changing Preview configuration.

The local `supabase/config.toml` describes localhost only; it does not identify or configure a hosted staging project. No performance migration was added, but the hosted project's migration ledger still needs to be checked by an authorized operator. The modified `supabase/seed.sql` contains local-only test users and fixture records; use it only in the disposable local cycle stack. Do not apply it to hosted Preview or Production. Create separate, unique staging test accounts there. The untracked `scripts/dev/bootstrap-superadmin.sql` is outside the reviewed release set and should not be staged without separate review.

## Staging deployment readiness snapshot

Repository-only audit on 2026-12-03. No authenticated Vercel or hosted Supabase dashboard was available, and no deployment or hosted request was made.

- [x] The current branch is `sandbox` and tracks `origin/sandbox`; this checkout has uncommitted changes, so those changes are not yet in a Vercel deployment.
- [x] The repository contains no `vercel.json` or linked `.vercel/project.json`; the installed Vercel CLI is absent. `docs/launch-and-sandbox.md` describes the intended `sandbox.kiakia.ng` Preview setup but does not prove that a Vercel project, domain, DNS record, or Preview environment exists.
- [x] Final local checks passed after the targeted Hook-callback rename: production build (62 routes), typecheck, lint (0 errors; 14 warnings), and unit tests (790/790). The build used the machine's existing environment; no local environment values were inspected.
- [x] No new runtime dependency or database migration was introduced by the performance work. The web package change is limited to test scripts; `pnpm-lock.yaml` is unchanged.
- [x] E2E fixtures are under `apps/web/e2e`; no fixture switch or fixture response handler was found in production application source. The service worker caches only same-origin immutable Next static assets. The browser public-browse envelope is versioned `v2`; the v1 envelope is removed on upgrade.
- [x] The tracked `.env.example` is the only tracked environment-like file. A high-confidence credential-pattern scan of tracked source found no matches. This does not include local ignored environment files; their contents were not read. The local-only seed credentials described above must not be used on a hosted project.
- [ ] Verify the Vercel project's repository link, production branch, app root/build settings, Preview domain assignment/protection, and Preview variables in the Vercel dashboard.
- [ ] Verify the dedicated staging Supabase project, region, Auth redirects/signup setting, and applied migration level in Supabase. Verify sandbox Monnify configuration independently.
- [ ] Run the isolated local database cycle (Docker and the Supabase CLI are not installed in this workspace), then perform the staging role/security checks and real-device performance matrix below.
- [ ] Record the actual Preview deployment SHA, Vercel execution region/runtime, Supabase project reference/region, CDN response headers, and app-to-database timings. None can be confirmed from this checkout.

The existing cycle suite exercises signup, vendor onboarding/menu creation, cart persistence, a mock Monnify checkout, webhook checks/idempotency, vendor order flow, rider dispatch/delivery, admin payouts, and refunds on an isolated local stack. The browse-cache spec is read-only. No fleet-manager-specific E2E flow or same-browser two-customer isolation flow was found. Include both in staging verification; code-level cart/checkout checks do not replace those integration runs.

Code review confirms `place_order()` scopes the open cart to the authenticated customer, verifies the vendor/item/option availability against current rows, and derives current item/option prices and fees in SQL; checkout display/cart snapshots do not supply the transactional price. The pre-submit checkout subtotal can still reflect the stored cart snapshot, so verify in the isolated flow that a changed price is clearly shown before a customer proceeds with payment.

**Payment verification release gate:** migration `0117_wallet_split_payment.sql` contains the current exact/under/overpayment accounting. Migration `0136_validate_payment_capture_receipt.sql` additionally checks capture arguments against the verified Monnify receipt and keeps late receipts for non-pending orders in an explicit reconciliation state. The local Supabase cycle still must pass before real payment traffic; Docker and the Supabase CLI were unavailable during this review.

Final `PAID` receipts below the amount due are credited to the customer's wallet once and leave the order pending. `PARTIALLY_PAID` receipts are saved as idempotent observations without wallet/escrow movement until Monnify reports a final status. A final payment arriving after an order becomes terminal stays pending with its verified receipt and a reconciliation event; operations must manually reconcile it. Business approval is still needed on whether those late funds should ultimately be provider-refunded or credited to the wallet.

## Real-user monitoring evaluation (not enabled)

- Existing: request correlation, `Server-Timing`, and opt-in `KIAKIA_PERF_DIAGNOSTICS=1` server diagnostics. The flag records every instrumented request while enabled; use only for a short, controlled staging window. No browser RUM collector or monitoring dependency is installed.
- Candidate: Vercel Speed Insights if the Vercel project and billing owner approve it. It covers field Core Web Vitals, but enabling it collects from all deployed environments and sends route/URL, network class, browser/device/OS, country, and Web Vital attribution data. Normalize paths and strip query strings or sensitive route identifiers before sending; do not include account, order, address, or search data.
- Proposed sampling: 100% only during a short, access-protected Preview measurement window; 10% of production page views initially, then adjust after reviewing sample counts and cost. Keep request IDs and server timings as the server-side correlation path; do not attach them to user identity.
- Destination/cost: Vercel Speed Insights dashboard. Current [pricing](https://vercel.com/docs/speed-insights/limits-and-pricing) lists 10,000 data points per rolling 30 days on Hobby; Pro lists a $10/project/month base plus $0.65 per 10,000 additional data points. The account plan and current usage are unknown, and collection scripts also use transfer/edge resources. Confirm current account pricing and retention before enabling it. Review the provider's [privacy and data fields](https://vercel.com/docs/speed-insights/privacy-policy) first.
- Privacy alternative: `web-vitals` can report LCP/CLS/INP to a same-origin endpoint, allowing a strict allowlist and existing log destination. It is not installed, and no approved RUM storage/retention destination exists here. Endpoint, access controls, retention, and any hosting/logging cost require approval before implementation.

No telemetry dependency, external collector, or RUM setting was added by this audit.

## Production checks after deploy

- [ ] Smoke-test `/home`, category filters, search, a vendor menu, cart feedback, sign-in, sign-out, and switching between two test accounts.
- [ ] Check a clean browser profile and a returning profile. Confirm the shell works before bootstrap finishes, public browse data revalidates, and stale/error states remain recoverable.
- [ ] Check Chrome DevTools Application > Service Workers and Cache Storage. Only hashed Next assets should appear in `kiakia-static-v1`; HTML and API responses must remain absent.
- [ ] Compare browse API error rate and p50/p95 latency with the pre-release baseline. Watch Supabase fetch timings, cache hit/request counts, browser JS transfer, and Core Web Vitals for the main customer routes.
- [ ] Keep diagnostics opt-in. Do not log response bodies, auth cookies, customer addresses, or payment data.

## Phase 6 staging and role verification

Do not use a production URL or production credentials for this pass. Before making requests, record and verify in the authorized deployment and Supabase dashboards:

- [ ] Preview deployment URL, commit SHA, deployment region, Supabase project reference, and database region.
- [ ] The preview points to a dedicated staging Supabase project and payment sandbox credentials. Stop if either target cannot be confirmed.
- [ ] Dedicated test identities exist for customer, vendor, fleet/rider, and administrator roles; use only seeded orders and vendors.
- [ ] Confirm the chosen mobile device/browser, network profile, cache state, and at least 20 warm samples for each repeated interaction scenario.

Exercise these flows independently and preserve role authorization boundaries:

| Role | Verification paths |
|---|---|
| Anonymous/customer | Home, cached browse restore, category/search, vendor menu, cart validation, checkout validation without payment capture, sign-in/out |
| Vendor | Dashboard navigation, incoming-order list and badge, order detail/status update, menu edit, repeated background refresh |
| Fleet/rider | Rider list, map load, assigned order detail, location freshness, navigation while background refresh is active |
| Administrator | Overview, orders, dispatch, audit history, repeated dashboard navigation |

For each role, record input-to-first-paint feedback, time to usable content, request/RSC counts, route JS transfer, LCP/CLS, and p50/p95/worst latency. Check that only the customer’s public browse envelope and guest cart are persisted in browser storage; do not persist vendor, fleet, admin, order, notification, or rider-location data. Verify authorization with the dedicated role accounts rather than weakening checks to make a flow pass.

Use `X-Kiakia-Request-Id` and `Server-Timing` to correlate slow requests with application and Supabase logs. Keep traces and HARs local until cookies, authorization headers, customer details, notification contents, order payloads, and rider coordinates have been removed. Do not execute a real payment or use real customer data.

Region alignment is not established by checked-in configuration. Confirm the deployment function region and staging database region in their authorized dashboards before running `scripts/perf/supabase-network-probe.mjs`; the probe makes requests to the configured Supabase host and must only run against verified staging.

## Phase 7 real-world validation

### What is known from this repository

- `docs/launch-and-sandbox.md` describes Vercel as the intended host and `sandbox.kiakia.ng` as a Preview deployment from the `sandbox` branch. This documents the setup; it does not prove that the Vercel project, branch domain, or Preview environment currently exists.
- There is no checked-in `vercel.json` or linked `.vercel/project.json`. The deployed Vercel function region and Supabase project/database region cannot be determined from this checkout. The app uses Next.js server routes and `proxy.ts`; no Edge runtime declaration was found in the app source.
- Next static files are content-hashed and served as immutable assets; browse API responses use `Cache-Control: no-store`. The customer service worker caches only same-origin hashed `/_next/static/` assets. Production CDN headers and cache behavior still need a staging request to verify.
- Public Supabase browse reads use Next's server data cache for 30 seconds (home) and 20 seconds (vendor menu and filters); vendor/menu/admin mutations invalidate the browse tags. The browser API responses remain `no-store`, and the local-storage browse envelope is `v2`. These are source settings; the hosted Vercel cache behavior still needs Preview verification.
- The performance diagnostics already available are dependency-free and opt-in. With `KIAKIA_PERF_DIAGNOSTICS=1`, server logs include low-cardinality `kiakia_perf` phases, request IDs, proxy `Server-Timing`, Supabase resource/status/duration, and server instance age. They do not log request URLs, response bodies, credentials, or customer details. Keep the flag enabled only for a short, low-traffic staging measurement window; it currently records every instrumented request during that window.
- Browser LCP/CLS/interaction/long-task measurements and cache/prefetch counters exist in the local fixture suite. There is no production browser telemetry collector or field INP pipeline in this repository. Do not treat fixture data as field data or add a paid collector without an approved destination, sampling rate, and retention policy.

### Access and configuration required

Before staging measurements, an authorized operator must provide or confirm:

1. Access to the Vercel project settings and deployment logs, the sandbox Preview URL, the `sandbox` branch deployment SHA, and the configured function region/runtime.
2. Confirmation in Vercel and Supabase dashboards that Preview uses a dedicated staging Supabase project, with its project reference and database region. Do not send secret values in chat or copy Production values into Preview.
3. Staging-only payment sandbox configuration, redirect URLs, and dedicated test identities for customer, vendor, fleet/rider, and administrator roles.
4. Confirmation that the sandbox domain is protected appropriately and points to the intended Preview environment. Stop if any target or credential environment is ambiguous.
5. Access to the selected Android, iPhone, and desktop devices, plus a way to record browser versions, device model, network profile, cache state, deployment SHA, and region pair for each sample set.

After those checks, run `scripts/perf/supabase-network-probe.mjs` only against the verified staging Supabase URL. Compare its request latency with the application region from the same deployment; keep the output local and redact project identifiers before sharing.

### Staging journey and device matrix

Run each scenario on an ordinary Android phone with Chrome, an iPhone with Safari, and a desktop browser (Chrome plus the supported Safari/Firefox browsers). Use a real device for the mobile runs. For each device, repeat on fast Wi-Fi, normal mobile data, and slow or unstable mobile data. Record the network profile and whether the run begins with a clean cache, a warm cache, or a stale cache.

For the customer role, exercise the complete journey on fresh install, close/reopen, warm return, and after an extended idle period:

1. Open `/home` and record first visible shell, first useful vendor content, TTFB, LCP, and layout stability separately.
2. Browse vendors; rapidly switch categories; search for meals; open multiple vendor menus; return to a previously visited vendor.
3. Add and remove cart items, change quantities, open checkout, and navigate backwards. Validate current prices, item availability, and cart ownership on the server. Stop before any payment capture.
4. Disable network during browse and restore it. Confirm stale content is labelled, fresh content revalidates, and failed requests can be retried.
5. Sign out, sign in with a different dedicated customer test account, and verify public-cache and cart isolation. Check logout and account switching in a clean and returning profile.
6. Leave the app idle long enough for its public cache to expire, then reopen it. Confirm cached content restores promptly while server refresh occurs separately.

Exercise vendor order management, menu changes, and repeated background refresh with the vendor identity; fleet/rider list, assigned-order details, location freshness, and background refresh with the rider identity; and overview, orders, dispatch, and audit history with the administrator identity. Use only seeded test records. Keep role authorization unchanged.

For each repeated interaction scenario, collect at least 20 samples on the same device/network/cache condition. Report p50, p95, worst observed, sample count, and the exact condition. Record immediate input feedback separately from fresh remote content readiness. Use browser Performance tools or the existing fixture observer for TTFB/LCP/CLS/INP and long tasks; use request IDs plus `Server-Timing`/`kiakia_perf` logs to correlate slow server requests. Do not assert a release failure from a single timing sample.

### Deployment and cache update checks

On the verified Preview deployment, inspect response headers and Cache Storage. Confirm only hashed static Next assets are cached, API/RSC/HTML responses are absent, and current menu/pricing validation still occurs at checkout. Deploy a new Preview build and test an already-open session as well as a returning session: the active worker must finish on its current version, then activate the new worker on a later navigation/reload without leaving the client on stale assets. Also test stale-cache refresh failure, recovery after connectivity returns, logout, and account switching. Retain old release static assets during any rollback window.

### Database-backed checks currently blocked

The full-cycle browser tests require Docker and the existing throwaway local stack. Docker is not available in the current workspace, and the Supabase CLI is not installed; the harness can fetch its pinned CLI version with `npx` when package-network access is available. The database-backed browse and full-cycle tests have not run here. When Docker Desktop is installed and running, Node >= 20.9 and pnpm dependencies are present, package access can fetch the pinned CLI, and Playwright Chromium is installed, run the isolated sequence in **Local database-backed verification** below. The harness uses a temporary `kiakia-e2ecycle` project, ports 58320-58324, a mock payment API, and test-only credentials; it refuses the normal local project ID/ports. Do not run against hosted or production credentials.

The staging role suites require the dedicated test identities above. `pnpm --filter web e2e` uses `E2E_BASE_URL`, `E2E_CUSTOMER_EMAIL`, `E2E_CUSTOMER_PASSWORD`, `E2E_VENDOR_EMAIL`, and `E2E_VENDOR_PASSWORD`; it covers the configured customer/vendor golden paths, not the whole fleet/admin matrix. Keep those values in the authorized local environment and never paste them into benchmark artifacts.

The local Phase 6 fixture results are recorded separately in `docs/performance-phase7-baseline.json`. A staging baseline must be a separate artifact captured after the device, region, and identity conditions are verified; do not merge synthetic fixture results into it.

## Capturing a slow production request

1. Reproduce with the same device class, browser, network type, and customer route. In DevTools Network, preserve the log and inspect `/api/public/browse/home`, `/api/public/browse/home/filter`, or `/api/public/browse/vendors/<slug>`.
2. Record the route, status, browser timing breakdown, transfer size, and `X-Kiakia-Request-Id`. With diagnostics enabled, also record the `Server-Timing` values and matching `kiakia_perf` log events (`proxy_auth`, `proxy_total`, `supabase_fetch`, and the browse operation phase).
3. Correlate the request ID and timestamp across application logs and Supabase logs. Separate browser/edge time from Supabase fetch time before changing query or cache behavior.
4. If sharing a HAR or trace for help, remove cookies, authorization headers, personal details, and any response bodies that could include customer information.

## Rollback

1. Stop the rollout and redeploy the last known-good application build, including its matching Next static assets and `/sw.js`, as one release.
2. Keep both releases' hashed `/_next/static/` files available during the rollback window so already-open pages can finish safely.
3. No data rollback or database action is needed. The v2 browser cache contains only public browse data; an older app can repopulate its v1 cache after rollback. A user may see a cold browse fetch after switching versions.
4. Re-run the customer smoke checks on both a fresh profile and a profile that visited the new release. Avoid asking users to clear all site data because that can remove their guest cart.

## Local database-backed verification

The database-backed cycle remains separate from the no-database fixture suite. Prerequisites: Docker running, Node >= 20.9, pnpm install complete, and Playwright Chromium installed. From the repository root:

```bash
pnpm --filter web exec playwright install chromium
pnpm --filter web e2e:cycle:up
pnpm --filter web e2e:cycle
pnpm --filter web e2e:browse
pnpm --filter web e2e:cycle:down
```

The stack-up step creates an isolated throwaway Supabase project and writes its test-only connection values to the temporary stack's `cycle.env`; the harness reads that file and supplies the required `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`, `E2E_SUPABASE_SERVICE_ROLE_KEY`, `E2E_MONNIFY_SECRET`, and `E2E_MONNIFY_MOCK_URL` values to the cycle. Do not copy production credentials into this flow. `e2e:browse` reads the same isolated stack setup. For the separate seeded-account suite, provide `E2E_CUSTOMER_EMAIL`, `E2E_CUSTOMER_PASSWORD`, `E2E_VENDOR_EMAIL`, and `E2E_VENDOR_PASSWORD` as described in `apps/web/playwright.config.ts`.
