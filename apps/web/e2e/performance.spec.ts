import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("collect anonymous customer browsing performance", async ({ page, browserName }, testInfo) => {
  test.setTimeout(120_000);
  const fixtureVendor = {
    id: "f3000000-0000-4000-8000-000000000001",
    name: "Performance Kitchen",
    slug: "performance-kitchen",
    category: "rice_dishes",
    avg_prep_mins: 20,
    rating_avg: 4.8,
    rating_count: 12,
    banner_url: null,
    is_accepting_orders: true,
    opening_hours: [],
    state: "FCT",
    location_lat: 9.05,
    location_lng: 7.45,
  };
  const fixtureMenu = {
    vendor: {
      id: fixtureVendor.id,
      name: fixtureVendor.name,
      slug: fixtureVendor.slug,
      category: fixtureVendor.category,
      description: "Local browser performance fixture",
      bannerUrl: null,
      logoUrl: null,
      ratingAvg: 4.8,
      ratingCount: 12,
      avgPrepMins: 20,
      isAcceptingOrders: true,
      minOrderKobo: 0,
      deliveryRadiusM: 5_000,
      operatingHours: [],
    },
    categories: [{
      id: "f3000000-0000-4000-8000-000000000002",
      name: "Rice",
      items: [{
        id: "f3000000-0000-4000-8000-000000000003",
        name: "Fixture Jollof Rice",
        description: "Synthetic performance data",
        imageUrl: null,
        priceKobo: 250_000,
        isAvailable: true,
        optionGroups: [],
      }],
    }],
  };

  // Deterministic public fixtures let this browser test run without database
  // credentials. The browse-cache cycle separately tests real local routes.
  await page.route("**/api/customer/bootstrap", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ snapshot: null }) }),
  );
  await page.route("**/api/public/browse/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/public/browse/home/filter") {
      const params = url.searchParams;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          vendors: [fixtureVendor],
          dishes: [],
          matchedCategories: [],
          applied: {
            state: params.get("state") || null,
            q: params.get("q") || undefined,
            category: params.get("category") || undefined,
            open: params.get("open") === "1",
            quick: params.get("quick") === "1",
            sort: params.get("sort") === "rating" ? "rating" : "name",
          },
          coverage: { vendorsComplete: true, candidateSetComplete: true, dishesComplete: true },
        }),
      });
    }
    if (url.pathname === "/api/public/browse/home") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ topRated: [fixtureVendor], allVendors: [fixtureVendor], dishes: [] }),
      });
    }
    if (url.pathname === `/api/public/browse/vendors/${fixtureVendor.slug}`) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixtureMenu) });
    }
    return route.continue();
  });

  await page.addInitScript(() => {
    const metrics = { lcp: 0, cls: 0, inp: 0, longTaskMs: 0 };
    Object.defineProperty(window, "__kiakiaPerf", { value: metrics, configurable: false });

    const observe = (type: string, record: (entry: PerformanceEntry) => void) => {
      try {
        new PerformanceObserver((list) => list.getEntries().forEach(record)).observe({
          type,
          buffered: true,
          ...(type === "event" ? { durationThreshold: 16 } : {}),
        });
      } catch {
        // Some browsers omit Event Timing or Long Tasks; report the metrics they support.
      }
    };

    observe("largest-contentful-paint", (entry) => {
      metrics.lcp = Math.max(metrics.lcp, entry.startTime);
    });
    observe("layout-shift", (entry) => {
      const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
      if (!shift.hadRecentInput) metrics.cls += shift.value ?? 0;
    });
    observe("event", (entry) => {
      metrics.inp = Math.max(metrics.inp, entry.duration);
    });
    observe("longtask", (entry) => {
      metrics.longTaskMs += entry.duration;
    });
  });

  let sameOriginRequests = 0;
  const appOrigin = new URL(
    (testInfo.project.use.baseURL as string | undefined) ??
      process.env.E2E_BASE_URL ??
      "http://localhost:3000",
  ).origin;
  const cspScriptErrors: string[] = [];
  const failedRequestsByPath: Record<string, number> = {};
  const categoryRequestMetrics: Array<{ duration_ms: number; status: number }> = [];
  const categoryRequests = new Map<object, number>();
  const warmCategorySamples: number[] = [];
  let warmCategoryRequestCount = 0;
  let menuReadRequests = 0;
  page.on("pageerror", (error) => console.error(JSON.stringify({ browser_error: error.message })));
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.error(JSON.stringify({ browser_console_error: message.text() }));
      if (/Content Security Policy directive.*script-src|violates the following Content Security Policy/i.test(message.text())) {
        cspScriptErrors.push(message.text());
      }
    }
  });
  page.on("requestfailed", (request) => {
    const path = new URL(request.url()).pathname;
    failedRequestsByPath[path] = (failedRequestsByPath[path] ?? 0) + 1;
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === appOrigin) sameOriginRequests += 1;
    if (url.origin === appOrigin && url.pathname === `/api/public/browse/vendors/performance-kitchen`) {
      menuReadRequests += 1;
    }
    if (url.origin === appOrigin && url.pathname === "/api/public/browse/home/filter") {
      categoryRequests.set(request, performance.now());
    }
  });
  page.on("response", (response) => {
    const request = response.request();
    const startedAt = categoryRequests.get(request);
    if (startedAt === undefined) return;
    categoryRequestMetrics.push({
      duration_ms: Math.round((performance.now() - startedAt) * 10) / 10,
      status: response.status(),
    });
  });

  const startedAt = performance.now();
  const response = await page.goto("/home", { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);
  await expect(page.locator("#vendor-results")).toBeVisible();
  const initialUsableMs = Math.round((performance.now() - startedAt) * 10) / 10;
  await page.waitForTimeout(1000);
  expect(cspScriptErrors).toEqual([]);

  const initial = await readBrowserMetrics(page);
  let addressPickerOpenMs: number | null = null;
  const addressPickerButton = page.getByRole("button", { name: /Set (delivery )?location/ }).first();
  if (await addressPickerButton.count()) {
    const addressStartedAt = performance.now();
    await addressPickerButton.click();
    await expect(page.getByRole("textbox", { name: "Search delivery area" })).toBeVisible();
    addressPickerOpenMs = Math.round((performance.now() - addressStartedAt) * 10) / 10;
    await page.getByRole("button", { name: "Close delivery location picker" }).click();
  }
  let categoryUrlUpdateMs: number | null = null;
  let categoryContentReadyMs: number | null = null;
  let categoryNavigationStatus = "no_category_link";
  let categoryPrefetchRequestsBeforeClick = 0;
  const categoryLink = page.locator("#home-categories-rail a[href*='category=']").first();
  if (await categoryLink.count()) {
    const categoryLabel = (await categoryLink.innerText()).trim();
    await categoryLink.hover();
    categoryPrefetchRequestsBeforeClick = categoryRequests.size;
    const navigationStartedAt = performance.now();
    await categoryLink.click();
    const navigated = await page.waitForURL(/category=/, { timeout: 3000 }).then(() => true, () => false);
    if (navigated) {
      await expect(page.locator("#vendor-results")).toBeVisible();
      categoryUrlUpdateMs = Math.round((performance.now() - navigationStartedAt) * 10) / 10;
      categoryNavigationStatus = "navigated";
      await expect(page.locator("#home-categories-rail a[href*='category=']").first()).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#vendor-results")).toContainText(`${categoryLabel} kitchens`);
      categoryContentReadyMs = Math.round((performance.now() - navigationStartedAt) * 10) / 10;
      const requestsBeforeWarmSwitches = categoryRequests.size;
      for (let index = 0; index < 5; index += 1) {
        await page.locator("#home-categories-rail a").filter({ hasText: /^All$/ }).click();
        await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
        const warmStartedAt = performance.now();
        await page.locator("#home-categories-rail a[href*='category=']").first().click();
        await expect(page.locator("#vendor-results")).toContainText(`${categoryLabel} kitchens`);
        warmCategorySamples.push(Math.round((performance.now() - warmStartedAt) * 10) / 10);
      }
      warmCategoryRequestCount = categoryRequests.size - requestsBeforeWarmSwitches;
      expect(warmCategoryRequestCount).toBe(0);
    } else {
      categoryNavigationStatus = "server_route_did_not_commit";
    }
  }

  const loginNavigationSamples: number[] = [];
  const loginLink = page.getByRole("link", { name: "Log in" }).first();
  if (await loginLink.count()) {
    for (let index = 0; index < 10; index += 1) {
      const started = performance.now();
      await loginLink.click();
      await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
      loginNavigationSamples.push(Math.round((performance.now() - started) * 10) / 10);
      await page.goBack();
      await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
      await expect(page.locator("#vendor-results")).toBeVisible();
    }
  }
  const afterInteractions = await readBrowserMetrics(page);

  // Keep the reload sample on the unfiltered landing page even when the
  // category route above successfully committed.
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#vendor-results")).toBeVisible();
  const warmReloadSamples: number[] = [];
  for (let index = 0; index < 10; index += 1) {
    const reloadStarted = performance.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#vendor-results")).toBeVisible();
    warmReloadSamples.push(Math.round((performance.now() - reloadStarted) * 10) / 10);
  }

  let vendorNavigationMs: number | null = null;
  let vendorNavigationStatus = "no_vendor_link";
  let vendorMenuReadyMs: number | null = null;
  let menuReadsBeforeOpen: number | null = null;
  let menuReadsAfterOpen: number | null = null;
  let menuReadsAfterReload: number | null = null;
  const vendorLink = page.locator("a[data-home-vendor-prefetch]").first();
  if (await vendorLink.count()) {
    await page.goto("/home", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#vendor-results")).toBeVisible();
    const firstVendor = page.locator("a[data-home-vendor-prefetch]").first();
    await firstVendor.scrollIntoViewIfNeeded();
    await firstVendor.hover();
    await expect.poll(() => menuReadRequests, { timeout: 5_000 }).toBeGreaterThan(0);
    menuReadsBeforeOpen = menuReadRequests;
    const navigationStartedAt = performance.now();
    await firstVendor.click();
    const navigated = await page.waitForURL(/\/vendors\//, { timeout: 3000 }).then(() => true, () => false);
    if (navigated) {
      await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
      await expect(page.getByRole("heading", { name: "Fixture Jollof Rice" })).toBeVisible();
      vendorMenuReadyMs = Math.round((performance.now() - navigationStartedAt) * 10) / 10;
      vendorNavigationMs = vendorMenuReadyMs;
      vendorNavigationStatus = "navigated";
      menuReadsAfterOpen = menuReadRequests;
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Fixture Jollof Rice" })).toBeVisible();
      menuReadsAfterReload = menuReadRequests;
      expect(menuReadsAfterOpen).toBe(menuReadsBeforeOpen);
      expect(menuReadsAfterReload).toBe(menuReadsBeforeOpen);
    } else {
      vendorNavigationStatus = "server_route_did_not_commit";
    }
  }

  let slowMobile: Awaited<ReturnType<typeof readBrowserMetrics>> | null = null;
  let slowMobileUsableMs: number | null = null;
  if (browserName === "chromium") {
    await page.setViewportSize({ width: 390, height: 844 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      connectionType: "cellular3g",
    });
    const slowMobileStarted = performance.now();
    await page.goto("/home", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#vendor-results")).toBeVisible();
    slowMobileUsableMs = Math.round((performance.now() - slowMobileStarted) * 10) / 10;
    await page.waitForTimeout(1000);
    slowMobile = await readBrowserMetrics(page);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
      connectionType: "wifi",
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
  }

  process.stdout.write(JSON.stringify({
    event: "kiakia_browser_perf",
    project: testInfo.project.name,
    viewport: testInfo.project.use.viewport,
    initial_usable_ms: initialUsableMs,
    initial,
    after_interactions: afterInteractions,
    address_picker_open_ms: addressPickerOpenMs,
    category_url_update_ms: categoryUrlUpdateMs,
    category_content_ready_ms: categoryContentReadyMs,
    category_navigation_status: categoryNavigationStatus,
    category_filter_requests_before_click: categoryPrefetchRequestsBeforeClick,
    category_filter_request_samples: categoryRequestMetrics,
    warm_category_switch_samples_ms: warmCategorySamples,
    warm_category_filter_requests: warmCategoryRequestCount,
    login_navigation_samples_ms: summarize(loginNavigationSamples),
    warm_reload_samples_ms: summarize(warmReloadSamples),
    vendor_navigation_ms: vendorNavigationMs,
    vendor_navigation_status: vendorNavigationStatus,
    vendor_menu_ready_ms: vendorMenuReadyMs,
    menu_reads_before_open: menuReadsBeforeOpen,
    menu_reads_after_open: menuReadsAfterOpen,
    menu_reads_after_reload: menuReadsAfterReload,
    slow_mobile: slowMobile,
    slow_mobile_usable_ms: slowMobileUsableMs,
    same_origin_requests: sameOriginRequests,
    failed_same_origin_requests_by_path: failedRequestsByPath,
  }) + "\n");
});

async function readBrowserMetrics(page: Page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const paint = performance.getEntriesByType("paint");
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const metrics = (window as unknown as Window & {
      __kiakiaPerf: { lcp: number; cls: number; inp: number; longTaskMs: number };
    }).__kiakiaPerf;
    const sameOrigin = resources.filter((entry) => entry.name.startsWith(location.origin));
    const scripts = sameOrigin.filter((entry) => entry.initiatorType === "script");
    const memory = (performance as Performance & {
      memory?: { usedJSHeapSize?: number };
    }).memory;

    return {
      ttfb_ms: nav ? Math.round((nav.responseStart - nav.requestStart) * 10) / 10 : null,
      document_transfer_bytes: nav?.transferSize ?? null,
      document_encoded_body_bytes: nav?.encodedBodySize ?? null,
      document_decoded_body_bytes: nav?.decodedBodySize ?? null,
      dom_content_loaded_ms: nav ? Math.round(nav.domContentLoadedEventEnd * 10) / 10 : null,
      fcp_ms: Math.round((paint.find((entry) => entry.name === "first-contentful-paint")?.startTime ?? 0) * 10) / 10,
      lcp_ms: Math.round(metrics.lcp * 10) / 10,
      cls: Math.round(metrics.cls * 1000) / 1000,
      inp_ms: Math.round(metrics.inp * 10) / 10,
      long_task_ms: Math.round(metrics.longTaskMs * 10) / 10,
      same_origin_transfer_bytes: sameOrigin.reduce((sum, entry) => sum + entry.transferSize, 0),
      same_origin_resource_count: sameOrigin.length,
      script_transfer_bytes: scripts.reduce((sum, entry) => sum + entry.transferSize, 0),
      largest_script_resources: scripts
        .map((entry) => ({
          path: new URL(entry.name).pathname.split("/").pop() ?? "unknown",
          transfer_bytes: entry.transferSize,
        }))
        .sort((a, b) => b.transfer_bytes - a.transfer_bytes)
        .slice(0, 8),
      js_heap_used_bytes: memory?.usedJSHeapSize ?? null,
    };
  });
}

function summarize(samples: number[]) {
  if (samples.length === 0) return { count: 0, p50_ms: null, p95_ms: null };
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50_ms: sorted[Math.floor((sorted.length - 1) * 0.5)],
    p95_ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}
