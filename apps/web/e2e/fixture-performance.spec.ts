import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Request as PlaywrightRequest, type Response } from "@playwright/test";
import { installPublicBrowseFixtures } from "./support/public-browse-perf-fixtures";

test.use({ serviceWorkers: "block" });

const STORAGE_KEY = "kiakia:public-browse:v2";
const HOME_KEY = "public-browse:v1:home:all";
const SAMPLE_COUNT = Math.max(1, Number.parseInt(process.env.KIAKIA_FIXTURE_SAMPLES ?? "10", 10) || 10);
const WARM_SAMPLE_COUNT = Math.max(1, Number.parseInt(process.env.KIAKIA_FIXTURE_WARM_SAMPLES ?? "20", 10) || 20);
const PREFETCH_SAMPLE_COUNT = Math.max(1, Number.parseInt(process.env.KIAKIA_FIXTURE_PREFETCH_SAMPLES ?? "10", 10) || 10);
const VENDOR_ROUTE_CHUNKS = readVendorOnlyChunkUrls();

function readVendorOnlyChunkUrls(): Set<string> {
  const distDir = process.env.NEXT_DIST_DIR ?? ".next";
  const statsPath = path.join(process.cwd(), distDir, "diagnostics", "route-bundle-stats.json");
  const stats = JSON.parse(readFileSync(statsPath, "utf8")) as Array<{
    route: string;
    firstLoadChunkPaths: string[];
  }>;
  const home = stats.find((entry) => entry.route === "/home");
  const vendor = stats.find((entry) => entry.route === "/vendors/[slug]");
  if (!home || !vendor) throw new Error(`Missing customer route bundle data at ${statsPath}`);

  const homeChunks = new Set(home.firstLoadChunkPaths.map((chunk) => chunk.replaceAll("\\", "/")));
  return new Set(vendor.firstLoadChunkPaths
    .map((chunk) => chunk.replaceAll("\\", "/"))
    .filter((chunk) => !homeChunks.has(chunk))
    .map((chunk) => {
      const staticIndex = chunk.lastIndexOf("/static/");
      if (staticIndex < 0) throw new Error(`Unexpected Next chunk path: ${chunk}`);
      return `/_next/${chunk.slice(staticIndex + 1)}`;
    }));
}

function isVendorRoutePrefetch(response: Response): boolean {
  const responseHeaders = response.headers();
  return isVendorRoutePrefetchRequest(response.request())
    && response.ok()
    && responseHeaders["content-type"]?.includes("text/x-component") === true;
}

function isVendorRoutePrefetchRequest(request: PlaywrightRequest): boolean {
  const requestHeaders = request.headers();
  return new URL(request.url()).pathname === "/vendors/fixture-the-place"
    && requestHeaders.rsc === "1"
    && requestHeaders["next-router-prefetch"] !== undefined;
}

test("fixture benchmarks cold, returning and stale-returning home visits", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const coldUsable: number[] = [];
  const shellUsable: number[] = [];
  let coldBrowserMetrics: Awaited<ReturnType<typeof readBrowserMetrics>> | undefined;

  for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) {
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
    const page = await context.newPage();
    await installPerformanceObserver(page);
    const fixture = await installPublicBrowseFixtures(page);
    fixture.setDelay("home", 180);
    fixture.setDelay("bootstrap", 3_000);

    const started = performance.now();
    const response = await page.goto("/home", { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    await expect(searchBox(page)).toBeVisible();
    shellUsable.push(performance.now() - started);
    await expect(vendorLink(page, "The Place")).toBeVisible();
    coldUsable.push(performance.now() - started);

    // The guest shell and controls work before account bootstrap is allowed to finish.
    expect(fixture.counters.bootstrap).toBe(1);
    expect(fixture.counters.completedBootstrap).toBe(0);
    await page.waitForTimeout(200);
    if (sample === SAMPLE_COUNT - 1) coldBrowserMetrics = await readBrowserMetrics(page);
    await context.close();
  }

  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  await installPerformanceObserver(page);
  const fixture = await installPublicBrowseFixtures(page);
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();
  const firstHomeReads = fixture.counters.home;
  expect(firstHomeReads).toBe(1);

  const secondTab = await context.newPage();
  const secondTabFixture = await installPublicBrowseFixtures(secondTab);
  await secondTab.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(secondTab, "The Place")).toBeVisible();
  expect(secondTabFixture.counters.home).toBe(0);
  await secondTab.close();

  const warmUsable: number[] = [];
  const warmRuns: Array<{
    sample: number;
    contentReadyMs: number;
    browserMetrics: Awaited<ReturnType<typeof readBrowserMetrics>>;
  }> = [];
  for (let sample = 0; sample < WARM_SAMPLE_COUNT; sample += 1) {
    // Keep this sample in the warm-cache window even on a slow CI workstation;
    // expiration and revalidation are measured explicitly below.
    await page.evaluate(({ key, homeKey }) => {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const envelope = JSON.parse(raw) as {
        entries: Array<{ key: string; updatedAt: number }>;
      };
      const row = envelope.entries.find((entry) => entry.key === homeKey);
      if (row) {
        row.updatedAt = Date.now();
        localStorage.setItem(key, JSON.stringify(envelope));
      }
    }, { key: STORAGE_KEY, homeKey: HOME_KEY });
    const started = performance.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(vendorLink(page, "The Place")).toBeVisible();
    const contentReadyMs = performance.now() - started;
    warmUsable.push(contentReadyMs);
    expect(fixture.counters.home).toBe(firstHomeReads);
    // Give the PerformanceObserver callback a frame to consume LCP, CLS and
    // Event Timing entries before preserving this repeat's diagnostics.
    await page.waitForTimeout(100);
    warmRuns.push({
      sample: sample + 1,
      contentReadyMs: round(contentReadyMs),
      browserMetrics: await readBrowserMetrics(page),
    });
  }

  const slowestWarmRun = [...warmRuns].sort((left, right) => right.contentReadyMs - left.contentReadyMs)[0];
  let warmTailTraceReplay: {
    contentReadyMs: number;
    browserMetrics: Awaited<ReturnType<typeof readBrowserMetrics>>;
  } | null = null;
  if (slowestWarmRun) {
    // The measured series stays untraced. Replay the same warm-cache condition
    // afterward so the attached Playwright trace cannot inflate its timings.
    const tracePath = testInfo.outputPath("warm-tail-replay.zip");
    await context.tracing.startChunk({ title: "Warm tail replay" });
    const traceStarted = performance.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(vendorLink(page, "The Place")).toBeVisible();
    const replayReadyMs = performance.now() - traceStarted;
    await page.waitForTimeout(100);
    const replayMetrics = await readBrowserMetrics(page);
    await context.tracing.stopChunk({ path: tracePath });
    // The Playwright test fixture owns another trace chunk and closes it at
    // teardown, so leave a fresh chunk active for its normal cleanup.
    await context.tracing.startChunk({ title: "Test teardown" });
    await testInfo.attach("warm-tail-replay.zip", { path: tracePath, contentType: "application/zip" });
    warmTailTraceReplay = { contentReadyMs: round(replayReadyMs), browserMetrics: replayMetrics };
  }

  const storedBeforeRefresh = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const envelope = JSON.parse(raw) as { entries: Array<{ key: string; updatedAt: number; data: unknown }> };
    return envelope.entries.find((entry) => entry.key === "public-browse:v1:home:all") ?? null;
  }, STORAGE_KEY);
  expect(storedBeforeRefresh).not.toBeNull();
  expect(storedBeforeRefresh?.updatedAt).toBeGreaterThan(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).not.toMatch(/location_lat|location_lng|customer@example|payment/i);

  // Set the stale timestamp before the app reads storage. Closing the prior
  // page first prevents its pending persistence callback from rewriting it.
  await page.close();
  const stalePage = await context.newPage();
  const staleCachedName = "Restored Cache Kitchen";
  await stalePage.addInitScript(({ key, homeKey, name }) => {
    const envelope = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      entries: Array<{ key: string; data: { topRated?: Array<{ name: string }> }; updatedAt: number }>;
    };
    const row = envelope.entries.find((entry) => entry.key === homeKey);
    if (!row || !row.data.topRated?.[0]) throw new Error("Home browse entry was not persisted");
    row.updatedAt = Date.now() - 60_000;
    row.data.topRated[0].name = name;
    localStorage.setItem(key, JSON.stringify(envelope));
  }, { key: STORAGE_KEY, homeKey: HOME_KEY, name: staleCachedName });
  const staleFixture = await installPublicBrowseFixtures(stalePage);
  staleFixture.setDelay("home", 8_000);
  const staleReloadStarted = performance.now();
  await stalePage.goto("/home", { waitUntil: "domcontentloaded" });
  const staleCachedVendor = stalePage.locator("#vendor-results a[data-home-vendor-prefetch]").filter({ hasText: staleCachedName }).first();
  await expect(staleCachedVendor).toBeVisible();
  await expect(staleCachedVendor).toHaveAttribute("href", "/vendors/fixture-the-place");
  expect(staleFixture.counters.home).toBe(1);
  expect(staleFixture.counters.completedHomes).toBe(0);
  const staleUsableMs = performance.now() - staleReloadStarted;
  // Wait for background synchronization separately from cached-content readiness.
  await expect.poll(() => staleFixture.counters.completedHomes, { timeout: 12_000 }).toBe(1);

  // An explicit persisted invalidation also triggers refresh when restored.
  await stalePage.close();
  const invalidatedPage = await context.newPage();
  await invalidatedPage.addInitScript(({ key, homeKey }) => {
    const envelope = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      entries: Array<{ key: string; updatedAt: number; invalidated?: boolean }>;
    };
    const row = envelope.entries.find((entry) => entry.key === homeKey);
    if (!row) throw new Error("Home browse entry was not persisted");
    row.updatedAt = Date.now();
    row.invalidated = true;
    localStorage.setItem(key, JSON.stringify(envelope));
  }, { key: STORAGE_KEY, homeKey: HOME_KEY });
  const invalidatedFixture = await installPublicBrowseFixtures(invalidatedPage);
  await invalidatedPage.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(invalidatedPage, "The Place")).toBeVisible();
  await expect.poll(() => invalidatedFixture.counters.home).toBe(1);

  const report = {
    event: "kiakia_fixture_startup_perf",
    environment: {
      browser: testInfo.project.name,
      viewport: testInfo.project.use.viewport ?? null,
      userAgent: await invalidatedPage.evaluate(() => navigator.userAgent),
      cpuCores: await invalidatedPage.evaluate(() => navigator.hardwareConcurrency),
      cpuAndNetworkThrottle: "none; local browser fixture",
      cacheState: "same browser context; public data and HTTP assets warmed by first navigation; service workers blocked",
      fixtureDelaysMs: { coldHome: 180, coldBootstrap: 3_000, warmHome: 0 },
      coldSampleCount: SAMPLE_COUNT,
      warmSampleCount: WARM_SAMPLE_COUNT,
    },
    samples: SAMPLE_COUNT,
    warm_samples_count: WARM_SAMPLE_COUNT,
    shell_usable_ms: summarize(shellUsable),
    cold_content_ready_ms: summarize(coldUsable),
    warm_content_ready_ms: summarize(warmUsable),
    stale_cached_content_ready_ms: Math.round(staleUsableMs * 10) / 10,
    cold_browser_metrics: coldBrowserMetrics,
    warm_browser_metric_distributions: {
      lcp_ms: summarize(warmRuns.map((run) => run.browserMetrics.lcp_ms ?? 0)),
      cls: summarize(warmRuns.map((run) => run.browserMetrics.cls)),
      interaction_latency_ms: summarize(warmRuns.map((run) => run.browserMetrics.interaction_latency_ms)),
      long_task_ms: summarize(warmRuns.map((run) => run.browserMetrics.long_task_ms)),
      long_task_count: summarize(warmRuns.map((run) => run.browserMetrics.long_tasks.length)),
    },
    warm_samples: warmRuns.map(({ sample, contentReadyMs, browserMetrics }) => ({
      sample,
      content_ready_ms: contentReadyMs,
      lcp_ms: browserMetrics.lcp_ms,
      cls: browserMetrics.cls,
      max_event_duration_ms: browserMetrics.interaction_latency_ms,
      long_task_ms: browserMetrics.long_task_ms,
      long_task_count: browserMetrics.long_tasks.length,
      cache_like_resource_count: browserMetrics.resource_cache_summary.cacheLikeCount,
      resource_count: browserMetrics.resource_cache_summary.totalCount,
    })),
    slowest_warm_sample: slowestWarmRun ? {
      sample: slowestWarmRun.sample,
      content_ready_ms: slowestWarmRun.contentReadyMs,
      browser_metrics: slowestWarmRun.browserMetrics,
    } : null,
    warm_tail_trace_replay: warmTailTraceReplay ? {
      content_ready_ms: warmTailTraceReplay.contentReadyMs,
      browser_metrics: warmTailTraceReplay.browserMetrics,
      trace_artifact: "warm-tail-replay.zip",
      note: "Trace is a warm-cache replay captured after the untraced sample series, so recording overhead does not affect the reported distribution.",
    } : null,
    second_tab_restored_public_cache: true,
    home_api_reads_through_revalidation: staleFixture.counters.home + invalidatedFixture.counters.home,
    note: "Synthetic browser fixtures; not production backend or network measurements.",
  };
  await testInfo.attach("startup-performance.json", {
    body: Buffer.from(JSON.stringify(report, null, 2)),
    contentType: "application/json",
  });
  process.stdout.write(JSON.stringify(report) + "\n");
  await context.close();
});

test("category, search, history and offline recovery stay responsive", async ({ page, context }) => {
  test.setTimeout(90_000);
  await installPerformanceObserver(page);
  const fixture = await installPublicBrowseFixtures(page);
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, 740));
  const riceCategory = page.locator("#home-categories-rail").getByRole("link", { name: "Rice Dishes" });
  await riceCategory.scrollIntoViewIfNeeded();
  await page.waitForTimeout(50);
  const beforeCategoryScroll = await page.evaluate(() => window.scrollY);
  await riceCategory.click();
  await expect(page).toHaveURL(/category=rice_dishes/);
  await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
  await expect(vendorLink(page, "The Place")).toBeVisible();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - beforeCategoryScroll)).toBeLessThan(80);
  const categoryRequestCount = fixture.counters.filters;

  const categorySwitchSamples: number[] = [];
  for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) {
    await page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true }).click();
    const started = performance.now();
    await page.locator("#home-categories-rail").getByRole("link", { name: "Rice Dishes" }).click();
    await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
    categorySwitchSamples.push(performance.now() - started);
  }
  expect(fixture.counters.filters).toBe(categoryRequestCount);

  await page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true }).click();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
  await page.goBack();
  await expect(page).toHaveURL(/category=rice_dishes/);
  await page.goBack();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  // Reopening the same category consumes the cached result with no new request.
  await page.locator("#home-categories-rail").getByRole("link", { name: "Rice Dishes" }).click();
  await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
  expect(fixture.counters.filters).toBe(categoryRequestCount);
  await page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true }).click();

  fixture.setDelay("filter", 450);
  const search = searchBox(page);
  const searchStarted = performance.now();
  await search.fill("suya");
  await expect(page).toHaveURL(/q=suya/);
  await expect(page.getByRole("status").filter({ hasText: "Searching" })).toBeVisible();
  await expect(search).toBeEnabled();
  await expect(page.locator("#vendor-results")).toContainText("Smoky Yard");
  const searchReadyMs = performance.now() - searchStarted;

  // Routed fixtures can still fulfil requests while Playwright marks the
  // browser offline, so abort the next filtered API call as well.
  fixture.failNext("filter");
  await context.setOffline(true);
  await search.fill("zobo");
  await expect(page).toHaveURL(/q=zobo/);
  await expect(page.locator('#vendor-results [role="alert"]')).toContainText("Search could not load", { timeout: 10_000 });
  await expect(search).toBeEnabled();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Retry search" }).first().click();
  await expect(page.locator("#vendor-results")).toContainText("Garden Zobo Cafe");
  const interactionMetrics = await readBrowserMetrics(page);

  process.stdout.write(JSON.stringify({
    event: "kiakia_fixture_interaction_perf",
    category_filter_cache_hits: 1,
    cached_category_switch_ms: summarize(categorySwitchSamples),
    category_filter_requests: fixture.counters.filters,
    search_ready_ms: Math.round(searchReadyMs * 10) / 10,
    offline_recovery: "passed",
    interaction_metrics: interactionMetrics,
    scroll_before_category: Math.round(beforeCategoryScroll),
    scroll_after_back: Math.round(await page.evaluate(() => window.scrollY)),
  }) + "\n");
});

test("vendor prefetch shares requests, respects limits, and skips constrained connections", async ({ browser }) => {
  test.setTimeout(360_000);
  const prefetchedSamples: number[] = [];
  const unprefetchedSamples: number[] = [];
  const prefetchedRouteRscRequestsDuringOpen: number[] = [];
  const unprefetchedRouteRscRequestsDuringOpen: number[] = [];
  let maxObservedConcurrentMenus = 0;

  const measureVendorOpen = async (prefetch: boolean) => {
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
    const page = await context.newPage();
    if (!prefetch) {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "connection", {
          configurable: true,
          value: { effectiveType: "2g", saveData: true },
        });
      });
    }
    const fixture = await installPublicBrowseFixtures(page);
    fixture.setDelay("menu", 260);
    const loadedVendorChunks = new Set<string>();
    page.on("requestfinished", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (VENDOR_ROUTE_CHUNKS.has(pathname)) loadedVendorChunks.add(pathname);
    });
    const routePrefetchPromise = prefetch
      ? page.waitForResponse(isVendorRoutePrefetch, { timeout: 15_000 }).then((response) => response, () => null)
      : null;
    let observedRoutePrefetchRequests = 0;
    let observedVendorRscRequests = 0;
    page.on("request", (request) => {
      const headers = request.headers();
      if (new URL(request.url()).pathname !== "/vendors/fixture-the-place" || headers.rsc !== "1") return;
      observedVendorRscRequests += 1;
      if (headers["next-router-prefetch"] !== undefined) observedRoutePrefetchRequests += 1;
    });
    const homeResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/public/browse/home",
    );
    await page.goto("/home", { waitUntil: "domcontentloaded" });
    expect((await homeResponse).status(), "the fixture home request should succeed before measuring vendor links").toBe(200);
    await expect.poll(() => fixture.counters.completedHomes).toBe(1);
    await expect(vendorLink(page, "The Place")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-kiakia-vendor-prefetch-ready", "true");
    const link = vendorLink(page, "The Place");

    if (prefetch) {
      // Keyboard focus is an explicit intent signal and starts the documented
      // full dynamic-route Link prefetch immediately.
      await link.focus();
      await expect(link).toHaveAttribute("data-intent-prefetch-enabled", "true");
      const routePrefetchResponse = await routePrefetchPromise;
      expect(routePrefetchResponse, "successful vendor RSC prefetch response should arrive before timing the click").not.toBeNull();
      expect(VENDOR_ROUTE_CHUNKS.size, "vendor route should have a route-only JavaScript chunk").toBeGreaterThan(0);
      await expect.poll(() => loadedVendorChunks.size, { timeout: 15_000 }).toBe(VENDOR_ROUTE_CHUNKS.size);
      await expect.poll(() => fixture.counters.menus["fixture-the-place"] ?? 0).toBeGreaterThan(0);
      await expect.poll(() => fixture.counters.completedMenusBySlug["fixture-the-place"] ?? 0).toBeGreaterThan(0);
    } else {
      await page.waitForTimeout(250);
      expect(fixture.counters.menus["fixture-the-place"] ?? 0).toBe(0);
      expect(observedRoutePrefetchRequests).toBe(0);
    }

    const requestsBeforeOpen = fixture.counters.menus["fixture-the-place"] ?? 0;
    const routeRscRequestsBeforeOpen = observedVendorRscRequests;
    const started = performance.now();
    await link.click();
    await expect(page).toHaveURL(/\/vendors\/fixture-the-place/);
    await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
    const elapsedMs = performance.now() - started;
    const requestsAfterOpen = fixture.counters.menus["fixture-the-place"] ?? 0;
    expect(
      requestsAfterOpen,
      `${prefetch ? "prefetched" : "unprefetched"} open started an unexpected number of menu requests (${requestsBeforeOpen} before, ${requestsAfterOpen} after)`,
    ).toBe(prefetch ? requestsBeforeOpen : requestsBeforeOpen + 1);
    const routeRscRequestsDuringOpen = observedVendorRscRequests - routeRscRequestsBeforeOpen;
    (prefetch ? prefetchedRouteRscRequestsDuringOpen : unprefetchedRouteRscRequestsDuringOpen)
      .push(routeRscRequestsDuringOpen);
    expect(fixture.counters.maxConcurrentMenus).toBeLessThanOrEqual(2);
    maxObservedConcurrentMenus = Math.max(maxObservedConcurrentMenus, fixture.counters.maxConcurrentMenus);
    // The visible menu readiness assertion above is the interaction boundary;
    // background route and image transfers are outside this measurement.
    await context.close();
    return elapsedMs;
  };

  for (let sample = 0; sample < PREFETCH_SAMPLE_COUNT; sample += 1) {
    prefetchedSamples.push(await measureVendorOpen(true));
    unprefetchedSamples.push(await measureVendorOpen(false));
  }

  // The click can join a menu request already in flight; it must not start a duplicate.
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  const fixture = await installPublicBrowseFixtures(page);
  fixture.setDelay("menu", 1_500);
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-kiakia-vendor-prefetch-ready", "true");
  const placeLink = vendorLink(page, "The Place");
  await placeLink.hover();
  await expect.poll(() => fixture.counters.menus["fixture-the-place"] ?? 0).toBeGreaterThan(0);
  await expect.poll(() => fixture.counters.activeMenus).toBeGreaterThan(0);
  const inFlightCount = fixture.counters.menus["fixture-the-place"];
  await placeLink.click();
  await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
  expect(fixture.counters.menus["fixture-the-place"]).toBe(inFlightCount);
  const cartStarted = performance.now();
  await page.getByRole("button", { name: "Add Fixture Jollof Rice" }).click();
  await expect(page.getByRole("status")).toContainText("Added Fixture Jollof Rice to your cart.");
  await expect(page.getByRole("button", { name: "Open cart, 1 item" })).toBeVisible();
  const cartFeedbackMs = Math.round((performance.now() - cartStarted) * 10) / 10;

  await page.goBack();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
  await expect(vendorLink(page, "The Place")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-kiakia-vendor-prefetch-ready", "true");
  const previouslyVisitedStarted = performance.now();
  await placeLink.click();
  await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
  const previouslyVisitedMs = Math.round((performance.now() - previouslyVisitedStarted) * 10) / 10;
  expect(fixture.counters.menus["fixture-the-place"]).toBe(inFlightCount);

  process.stdout.write(JSON.stringify({
    event: "kiakia_fixture_vendor_prefetch_perf",
    samples: PREFETCH_SAMPLE_COUNT,
    prefetched_navigation_ms: summarize(prefetchedSamples),
    unprefetched_navigation_ms: summarize(unprefetchedSamples),
    prefetched_route_rsc_requests_during_open: summarize(prefetchedRouteRscRequestsDuringOpen),
    unprefetched_route_rsc_requests_during_open: summarize(unprefetchedRouteRscRequestsDuringOpen),
    max_concurrent_menu_requests: maxObservedConcurrentMenus,
    in_flight_duplicate_request_count: fixture.counters.menus["fixture-the-place"],
    constrained_connection: "menu prefetch skipped until user opened vendor",
    cart_feedback: "passed",
    cart_feedback_ms: cartFeedbackMs,
    previously_visited_vendor_open_ms: previouslyVisitedMs,
  }) + "\n");
  await page.waitForLoadState("networkidle");
  await context.close();
});

test("slow mobile network leaves the customer shell usable while data is pending", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await installPerformanceObserver(page);
  const fixture = await installPublicBrowseFixtures(page);
  fixture.setDelay("home", 700);
  fixture.setDelay("filter", 8_000);
  fixture.setDelay("bootstrap", 1_200);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 180,
    downloadThroughput: (750 * 1024) / 8,
    uploadThroughput: (250 * 1024) / 8,
    connectionType: "cellular3g",
  });

  const started = performance.now();
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(searchBox(page)).toBeVisible();
  await expect(page.getByText("Browse", { exact: true })).toBeVisible();
  await expect(page.getByText("Check your connection and try again. Your cart and account are still available.")).toHaveCount(0);
  if (process.env.KIAKIA_FIXTURE_CAPTURE_SCREENSHOTS === "1") {
    await testInfo.attach("mobile-shell.png", {
      body: await page.screenshot({ fullPage: false }),
      contentType: "image/png",
    });
  }
  const shellUsableMs = Math.round((performance.now() - started) * 10) / 10;
  const initialMetrics = await readBrowserMetrics(page);
  const openFilter = page.locator("#home-filter-chips-rail").getByRole("link", { name: /Open now/ });
  const filteredResponse = page.waitForResponse((response) =>
    response.url().includes("/api/public/browse/home/filter") && response.url().includes("open=1"),
  );
  const filterStarted = performance.now();
  await openFilter.click();
  await expect(page).toHaveURL(/open=1/);
  await expect(page.getByRole("status").filter({ hasText: "Finding matching kitchens" })).toBeVisible();
  const pendingResultsSection = await page.locator('#vendor-results section[class*="min-h"]').elementHandle();
  await pendingResultsSection?.evaluate((element) => {
    type LayoutSnapshot = {
      at: number;
      rect: [number, number, number, number];
      display: string;
      visibility: string;
      opacity: string;
      parentClass: string | null;
      parentRect: [number, number, number, number] | null;
    };
    type LayoutMutation = {
      at: number;
      kind: string;
      target: string;
      removed: string[];
      added: string[];
    };
    type LayoutWindow = Window & {
      __kiakiaLayoutTimeline?: LayoutSnapshot[];
      __kiakiaLayoutMutations?: LayoutMutation[];
    };
    const timeline: LayoutSnapshot[] = [];
    const mutations: LayoutMutation[] = [];
    const targetWindow = window as LayoutWindow;
    targetWindow.__kiakiaLayoutTimeline = timeline;
    targetWindow.__kiakiaLayoutMutations = mutations;
    let previousKey = "";
    const sample = () => {
      const rect = element.getBoundingClientRect();
      const parent = element.parentElement;
      const parentRect = parent?.getBoundingClientRect();
      const next: LayoutSnapshot = {
        at: Math.round(performance.now() * 10) / 10,
        rect: [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 10) / 10) as LayoutSnapshot["rect"],
        display: getComputedStyle(element).display,
        visibility: getComputedStyle(element).visibility,
        opacity: getComputedStyle(element).opacity,
        parentClass: parent?.className ?? null,
        parentRect: parentRect
          ? [parentRect.x, parentRect.y, parentRect.width, parentRect.height].map((value) => Math.round(value * 10) / 10) as LayoutSnapshot["parentRect"]
          : null,
      };
      const key = JSON.stringify({ ...next, at: undefined });
      if (key !== previousKey) timeline.push(next);
      previousKey = key;
    };
    // Keep layout diagnostics observer-driven. Timer polling here forced
    // geometry and computed-style reads during the measured path.
    sample();
    const resizeObserver = new ResizeObserver(sample);
    resizeObserver.observe(element);
    if (element.parentElement) resizeObserver.observe(element.parentElement);
    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target instanceof Element ? record.target : null;
        const describe = (node: Node) => node instanceof Element
          ? `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${typeof node.className === "string" && node.className ? `.${node.className.trim().replace(/\s+/g, ".")}` : ""}`
          : node.nodeName.toLowerCase();
        mutations.push({
          at: Math.round(performance.now() * 10) / 10,
          kind: `${record.type}:${record.attributeName ?? "children"}`,
          target: target ? describe(target) : "unknown",
          removed: Array.from(record.removedNodes, describe),
          added: Array.from(record.addedNodes, describe),
        });
      }
    });
    mutationObserver.observe(document.querySelector("#vendor-results") ?? element, {
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "aria-busy"],
      childList: true,
      subtree: true,
    });
  });
  expect((await filteredResponse).ok()).toBe(true);
  await expect(page.locator("#vendor-results")).toContainText("The Place");
  await expect(page.locator("#vendor-results [role=status]")).toHaveCount(0);
  await expect(page.locator("#vendor-results")).not.toContainText("Smoky Yard");
  const filterClickToFreshMs = Math.round((performance.now() - filterStarted) * 10) / 10;
  const resultsReadyMs = Math.round((performance.now() - started) * 10) / 10;
  const metrics = await readBrowserMetrics(page);
  expect(metrics.cls, "customer filter updates should not cause a late layout shift").toBeLessThan(0.1);
  const resultsSectionState = pendingResultsSection
    ? await pendingResultsSection.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        retained: element.isConnected,
        currentNode: element === document.querySelector('#vendor-results section[class*="min-h"]'),
        className: element.className,
        display: getComputedStyle(element).display,
        rect: [rect.x, rect.y, rect.width, rect.height],
      };
    })
    : null;
  const layoutDiagnostics = await page.evaluate(() => {
    const targetWindow = window as Window & {
      __kiakiaLayoutTimeline?: unknown[];
      __kiakiaLayoutMutations?: unknown[];
    };
    return {
      timeline: targetWindow.__kiakiaLayoutTimeline ?? [],
      mutations: targetWindow.__kiakiaLayoutMutations ?? [],
    };
  });
  await cdp.detach();

  process.stdout.write(JSON.stringify({
    event: "kiakia_fixture_slow_network_perf",
    network: "3G, 180 ms RTT, 4x CPU slowdown",
    shell_usable_ms: shellUsableMs,
    filtered_content_ready_ms: resultsReadyMs,
    filter_click_to_fresh_results_ms: filterClickToFreshMs,
    pending_results_section: resultsSectionState,
    pending_results_layout_diagnostics: layoutDiagnostics,
    initial_metrics_before_interaction: initialMetrics,
    metrics,
    bootstrap_completed_after_shell_check: fixture.counters.completedBootstrap > 0,
  }) + "\n");
});

test("corrupt or unavailable storage is safe, and partial browse data is labelled", async ({ browser }) => {
  test.setTimeout(90_000);
  const corruptContext = await browser.newContext();
  await corruptContext.addInitScript((key) => localStorage.setItem(key, "corrupted cache"), STORAGE_KEY);
  const corruptPage = await corruptContext.newPage();
  const corruptFixture = await installPublicBrowseFixtures(corruptPage);
  await corruptPage.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(corruptPage, "The Place")).toBeVisible();
  expect(corruptFixture.counters.home).toBe(1);
  await expect.poll(() => corruptPage.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))
    .toContain(HOME_KEY);
  await corruptPage.waitForLoadState("networkidle");
  await corruptContext.close();

  const quotaContext = await browser.newContext();
  await quotaContext.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Quota exceeded", "QuotaExceededError");
      setItem.call(this, name, value);
    };
  }, STORAGE_KEY);
  const quotaPage = await quotaContext.newPage();
  const quotaFixture = await installPublicBrowseFixtures(quotaPage);
  await quotaPage.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(quotaPage, "The Place")).toBeVisible();
  expect(quotaFixture.counters.home).toBe(1);
  expect(await quotaPage.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull();
  await quotaPage.waitForLoadState("networkidle");
  await quotaContext.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  const fixture = await installPublicBrowseFixtures(page);
  fixture.setCoverage({ vendorsComplete: false, candidateSetComplete: false, dishesComplete: false });
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();
  await page.locator("#home-categories-rail").getByRole("link", { name: "Beans Dishes" }).click();
  await expect(page.getByRole("status")).toContainText("partial set of matches");
  await expect(page.getByText("We couldn't check every kitchen")).toBeVisible();
  await expect(page.getByText("Nothing matched that")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry search" })).toBeVisible();

  process.stdout.write(JSON.stringify({
    event: "kiakia_fixture_cache_safety",
    corrupt_storage: "recovered",
    quota_storage: "browse remained usable; writes ignored",
    partial_coverage: "clearly labelled; no false no-results message",
    coordinates_and_private_account_data: "excluded from persisted public cache",
  }) + "\n");
  await page.waitForLoadState("networkidle");
  await context.close();
});

function vendorLink(page: Page, name: string) {
  return page.locator("#vendor-results a[data-intent-prefetch-enabled]").filter({ hasText: name }).first();
}

function searchBox(page: Page) {
  return page.locator('input[name="q"]:visible').first();
}

async function installPerformanceObserver(page: Page) {
  await page.addInitScript(() => {
    const metrics = {
      lcp: 0,
      lcpCandidates: [] as Array<{ startTime: number; size: number; url: string | null; element: string | null; sectionHeading: string | null; text: string | null }>,
      cls: 0,
      layoutShifts: [] as Array<{
        startTime: number;
        value: number;
        hadRecentInput: boolean;
        sources: Array<{ element: string | null; sectionHeading: string | null; previousRect: number[]; currentRect: number[] }>;
      }>,
      eventLatency: 0,
      eventTimings: [] as Array<{
        name: string;
        startTime: number;
        durationMs: number;
        processingStartMs: number;
        processingEndMs: number;
        presentationTimeMs: number | null;
        interactionId: number | null;
        target: string | null;
      }>,
      longTaskMs: 0,
      longTasks: [] as Array<{ startTime: number; durationMs: number; attribution: string[] }>,
    };
    Object.defineProperty(window, "__kiakiaFixturePerf", { value: metrics, configurable: false });
    const describeElement = (element: Element | null) => {
      if (!element) return null;
      const id = element.id ? `#${element.id}` : "";
      const classes = element.getAttribute("class")?.trim().split(/\s+/).filter(Boolean).slice(0, 3).map((name) => `.${name}`).join("") ?? "";
      const marker = [...element.attributes].find((attribute) => attribute.name.startsWith("data-"));
      const data = marker ? `[${marker.name}=${JSON.stringify(marker.value)}]` : "";
      return `${element.tagName.toLowerCase()}${id}${classes}${data}`;
    };
    const describeSectionHeading = (element: Element | null) =>
      element?.closest("section")?.querySelector("h1, h2, h3")?.textContent?.trim().slice(0, 100) ?? null;
    const rect = (value: DOMRectReadOnly | DOMRect | undefined) => value
      ? [value.x, value.y, value.width, value.height].map((part) => Math.round(part * 10) / 10)
      : [];
    const observe = (type: string, record: (entry: PerformanceEntry) => void) => {
      try {
        new PerformanceObserver((list) => list.getEntries().forEach(record)).observe({
          type,
          buffered: true,
          ...(type === "event" ? { durationThreshold: 16 } : {}),
        });
      } catch {
        // Some engines do not expose Event Timing or Long Tasks.
      }
    };
    observe("largest-contentful-paint", (entry) => {
      const lcp = entry as PerformanceEntry & { element?: Element | null; size?: number; url?: string };
      metrics.lcp = Math.max(metrics.lcp, entry.startTime);
      metrics.lcpCandidates.push({
        startTime: Math.round(entry.startTime * 10) / 10,
        size: lcp.size ?? 0,
        url: lcp.url || null,
        element: describeElement(lcp.element ?? null),
        sectionHeading: describeSectionHeading(lcp.element ?? null),
        text: lcp.element?.textContent?.trim().replace(/\s+/g, " ").slice(0, 100) ?? null,
      });
      if (metrics.lcpCandidates.length > 12) metrics.lcpCandidates.shift();
    });
    observe("layout-shift", (entry) => {
      const shift = entry as PerformanceEntry & {
        value?: number;
        hadRecentInput?: boolean;
        sources?: Array<{ node?: Element | null; previousRect?: DOMRectReadOnly; currentRect?: DOMRectReadOnly }>;
      };
      const hadRecentInput = shift.hadRecentInput === true;
      const value = shift.value ?? 0;
      if (!hadRecentInput) metrics.cls += value;
      metrics.layoutShifts.push({
        startTime: Math.round(entry.startTime * 10) / 10,
        value: Math.round(value * 10000) / 10000,
        hadRecentInput,
        sources: (shift.sources ?? []).slice(0, 5).map((source) => ({
          element: describeElement(source.node ?? null),
          sectionHeading: describeSectionHeading(source.node ?? null),
          previousRect: rect(source.previousRect),
          currentRect: rect(source.currentRect),
        })),
      });
      if (metrics.layoutShifts.length > 30) metrics.layoutShifts.shift();
    });
    observe("event", (entry) => {
      const timing = entry as PerformanceEventTiming & { presentationTime?: number; interactionId?: number };
      metrics.eventLatency = Math.max(metrics.eventLatency, timing.duration);
      metrics.eventTimings.push({
        name: timing.name,
        startTime: Math.round(timing.startTime * 10) / 10,
        durationMs: Math.round(timing.duration * 10) / 10,
        processingStartMs: Math.round(timing.processingStart * 10) / 10,
        processingEndMs: Math.round(timing.processingEnd * 10) / 10,
        presentationTimeMs: typeof timing.presentationTime === "number" ? Math.round(timing.presentationTime * 10) / 10 : null,
        interactionId: timing.interactionId ?? null,
        target: timing.target instanceof Element ? describeElement(timing.target) : null,
      });
      if (metrics.eventTimings.length > 30) metrics.eventTimings.shift();
    });
    observe("longtask", (entry) => {
      metrics.longTaskMs += entry.duration;
      const longTask = entry as PerformanceEntry & { attribution?: Array<{ name?: string; containerType?: string; containerName?: string; containerId?: string }> };
      metrics.longTasks.push({
        startTime: Math.round(entry.startTime * 10) / 10,
        durationMs: Math.round(entry.duration * 10) / 10,
        attribution: (longTask.attribution ?? []).slice(0, 4).map((item) =>
          [item.name, item.containerType, item.containerName, item.containerId].filter(Boolean).join(":"),
        ),
      });
      if (metrics.longTasks.length > 30) metrics.longTasks.shift();
    });
  });
}

async function readBrowserMetrics(page: Page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const paints = performance.getEntriesByType("paint");
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const metrics = (window as unknown as Window & {
      __kiakiaFixturePerf: {
        lcp: number;
        lcpCandidates: Array<{ startTime: number; size: number; url: string | null; element: string | null; sectionHeading: string | null; text: string | null }>;
        cls: number;
        layoutShifts: Array<{
          startTime: number;
          value: number;
          hadRecentInput: boolean;
          sources: Array<{ element: string | null; sectionHeading: string | null; previousRect: number[]; currentRect: number[] }>;
        }>;
        eventLatency: number;
        eventTimings: Array<{
          name: string;
          startTime: number;
          durationMs: number;
          processingStartMs: number;
          processingEndMs: number;
          presentationTimeMs: number | null;
          interactionId: number | null;
          target: string | null;
        }>;
        longTaskMs: number;
        longTasks: Array<{ startTime: number; durationMs: number; attribution: string[] }>;
      };
    }).__kiakiaFixturePerf;
    const sameOrigin = resources.filter((entry) => entry.name.startsWith(location.origin));
    const scripts = sameOrigin.filter((entry) => entry.initiatorType === "script");
    const lcpCandidate = metrics.lcpCandidates.at(-1) ?? null;
    const lcpResource = lcpCandidate?.url
      ? resources.find((entry) => entry.name === lcpCandidate.url) ?? null
      : null;
    const resourceCacheSummary = {
      totalCount: sameOrigin.length,
      cacheLikeCount: sameOrigin.filter((entry) => entry.transferSize === 0 && entry.decodedBodySize > 0).length,
      zeroTransfer: sameOrigin.filter((entry) => entry.transferSize === 0).length,
      transferredBytes: sameOrigin.reduce((sum, entry) => sum + entry.transferSize, 0),
      routes: sameOrigin.slice(-40).map((entry) => ({
        path: new URL(entry.name).pathname,
        initiator: entry.initiatorType,
        transferBytes: entry.transferSize,
        decodedBytes: entry.decodedBodySize,
        durationMs: Math.round(entry.duration * 10) / 10,
      })),
    };
    return {
      ttfb_ms: nav ? Math.round((nav.responseStart - nav.requestStart) * 10) / 10 : null,
      dom_content_loaded_ms: nav ? Math.round(nav.domContentLoadedEventEnd * 10) / 10 : null,
      fcp_ms: Math.round((paints.find((entry) => entry.name === "first-contentful-paint")?.startTime ?? 0) * 10) / 10,
      lcp_ms: Math.round(metrics.lcp * 10) / 10,
      lcp_element: lcpCandidate,
      lcp_timing_breakdown: lcpCandidate ? {
        server_response_ms: nav ? Math.round(nav.responseStart * 10) / 10 : null,
        resource_discovery_delay_ms: lcpResource && nav ? Math.round(Math.max(0, lcpResource.startTime - nav.responseStart) * 10) / 10 : null,
        resource_load_duration_ms: lcpResource ? Math.round((lcpResource.responseEnd - lcpResource.startTime) * 10) / 10 : null,
        element_render_delay_ms: lcpResource
          ? Math.round(Math.max(0, metrics.lcp - lcpResource.responseEnd) * 10) / 10
          : nav ? Math.round(Math.max(0, metrics.lcp - nav.responseStart) * 10) / 10 : null,
        resource_path: lcpResource ? new URL(lcpResource.name).pathname : null,
      } : null,
      cls: Math.round(metrics.cls * 1000) / 1000,
      layout_shifts: metrics.layoutShifts,
      interaction_latency_ms: Math.round(metrics.eventLatency * 10) / 10,
      event_timings: metrics.eventTimings,
      long_task_ms: Math.round(metrics.longTaskMs * 10) / 10,
      long_tasks: metrics.longTasks,
      initial_script_transfer_bytes: scripts.reduce((sum, entry) => sum + entry.transferSize, 0),
      same_origin_transfer_bytes: sameOrigin.reduce((sum, entry) => sum + entry.transferSize, 0),
      resource_cache_summary: resourceCacheSummary,
      script_count: scripts.length,
    };
  });
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((left, right) => left - right);
  return {
    count: sorted.length,
    p50_ms: round(sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0),
    p95_ms: round(sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0),
    worst_ms: round(sorted[sorted.length - 1] ?? 0),
  };
}
