import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { installPublicBrowseFixtures } from "./support/public-browse-perf-fixtures";

test.use({ serviceWorkers: "block" });

test("profiles cold, warm, cached-filter and prefetched-vendor execution", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await installBrowserProfile(page);
  const fixture = await installPublicBrowseFixtures(page);
  fixture.setDelay("home", 180);
  fixture.setDelay("filter", 450);
  fixture.setDelay("menu", 180);

  const cdp = await page.context().newCDPSession(page);
  const traceEvents: Array<Record<string, unknown>> = [];
  cdp.on("Tracing.dataCollected", ({ value }: { value: Array<Record<string, unknown>> }) => {
    traceEvents.push(...value);
  });
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Performance.enable");
  await cdp.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler,v8.execute,blink.user_timing",
    options: "sampling-frequency=1000",
    transferMode: "ReportEvents",
  });
  let tracingStopped = false;
  const stopTracing = async () => {
    if (tracingStopped) return;
    const complete = new Promise<void>((resolveComplete) => {
      cdp.once("Tracing.tracingComplete", () => resolveComplete());
    });
    await cdp.send("Tracing.end").catch(() => undefined);
    await Promise.race([complete, new Promise<void>((resolveComplete) => setTimeout(resolveComplete, 10_000))]);
    tracingStopped = true;
  };

  try {
    await page.goto("/home", { waitUntil: "domcontentloaded" });
    await expect(searchBox(page)).toBeVisible();
    await expect(vendorLink(page, "The Place")).toBeVisible();
    const coldNavigationMetrics = await readNavigationMetrics(page);
    const coldPageResources = await readClientResources(page);
    const supabaseRootChunks = await readSupabaseRootChunkPaths();
    const coldSupabaseChunks = coldPageResources.scriptPaths.filter((path) => supabaseRootChunks.includes(path));
    const coldStorageCalls = await page.evaluate(() =>
      (window as Window & { __kiakiaProfile?: ProfileSnapshot }).__kiakiaProfile?.storageCalls ?? [],
    );
    const coldSupabaseAuthStorageReads = coldStorageCalls.filter(({ method, key }) =>
      method === "getItem" && typeof key === "string" && /^sb-.+-auth-token$/i.test(key),
    );
    expect(coldSupabaseAuthStorageReads, "anonymous home content should not initialize Supabase auth").toEqual([]);

    const rice = page.locator("#home-categories-rail").getByRole("link", { name: "Rice Dishes" });
    const filterResponse = page.waitForResponse((response) =>
      response.url().includes("/api/public/browse/home/filter") && response.url().includes("category=rice_dishes"),
    );
    await rice.click();
    expect((await filterResponse).ok()).toBe(true);
    await expect(page.locator("#vendor-results").getByRole("heading", { name: "Rice Dishes kitchens" })).toBeVisible();
    await expect(page.locator("#vendor-results [role=status]")).toHaveCount(0);
    const requestsAfterFirstCategory = fixture.counters.filters;

    await page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true }).click();
    await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
    await expect(vendorLink(page, "The Place")).toBeVisible();
    await rice.click();
    await expect(page.locator("#vendor-results").getByRole("heading", { name: "Rice Dishes kitchens" })).toBeVisible();
    await expect(page.locator("#vendor-results [role=status]")).toHaveCount(0);
    expect(fixture.counters.filters).toBe(requestsAfterFirstCategory);

    await page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true }).click();
    await expect(vendorLink(page, "The Place")).toBeVisible();
    const searchResponse = page.waitForResponse((response) =>
      response.url().includes("/api/public/browse/home/filter") && response.url().includes("q=zobo"),
    );
    await searchBox(page).fill("zobo");
    expect((await searchResponse).ok()).toBe(true);
    await expect(page.locator("#vendor-results").getByRole("heading", { name: /Results for.+zobo/ })).toBeVisible();
    await expect(page.locator("#vendor-results [role=status]")).toHaveCount(0);
    await expect(vendorLink(page, "Garden Zobo Cafe")).toBeVisible();

    await page.goto("/home", { waitUntil: "domcontentloaded" });
    await expect(vendorLink(page, "The Place")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(vendorLink(page, "The Place")).toBeVisible();
    const warmNavigationMetrics = await readNavigationMetrics(page);

    const vendor = vendorLink(page, "The Place");
    await vendor.hover();
    await expect.poll(() => fixture.counters.completedMenusBySlug["fixture-the-place"] ?? 0).toBeGreaterThan(0);
    const menuRequestsBeforeOpen = fixture.counters.menus["fixture-the-place"] ?? 0;
    const vendorOpenStarted = performance.now();
    await vendor.click();
    await expect(page).toHaveURL(/\/vendors\/fixture-the-place/);
    await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
    const prefetchedVendorOpenElapsedMs = performance.now() - vendorOpenStarted;
    expect(fixture.counters.menus["fixture-the-place"] ?? 0).toBe(menuRequestsBeforeOpen);

    await page.waitForTimeout(100);
    await stopTracing();
    const browserProfile = await page.evaluate(() => {
      const state = (window as Window & { __kiakiaProfile?: ProfileSnapshot }).__kiakiaProfile;
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      return {
        interactions: state?.interactions ?? [],
        longTasks: state?.longTasks ?? [],
        eventTimings: state?.eventTimings ?? [],
        storageCalls: state?.storageCalls ?? [],
        cacheSerializationCalls: state?.cacheSerializationCalls ?? [],
        navigation: navigation ? {
          type: navigation.type,
          responseStartMs: navigation.responseStart,
          domContentLoadedMs: navigation.domContentLoadedEventEnd,
          loadMs: navigation.loadEventEnd,
          transferSize: navigation.transferSize,
        } : null,
      };
    });
    const cdpMetrics = await readCdpMetrics(cdp);

    process.stdout.write(`${JSON.stringify({
      event: "kiakia_fixture_execution_profile",
      label: process.env.KIAKIA_PROFILE_LABEL ?? "local",
      cold_navigation: coldNavigationMetrics,
      warm_navigation: warmNavigationMetrics,
      cold_page_resources: coldPageResources,
      supabase_root_chunks: supabaseRootChunks,
      cold_supabase_chunks: coldSupabaseChunks,
      cold_supabase_auth_storage_reads: coldSupabaseAuthStorageReads.length,
      cdp_metrics: cdpMetrics,
      cached_category_requests: 0,
      prefetched_vendor_open_driver_elapsed_ms: round(prefetchedVendorOpenElapsedMs),
      browser_profile: summarizeBrowserProfile(browserProfile),
      trace: summarizeTrace(traceEvents),
      trace_event_count: traceEvents.length,
      note: "Production build, isolated browser context, cache disabled for the first navigation. Supabase browser chunks are matched against the home route manifest and cold page scripts; auth-token storage reads are tracked separately. Fixture API delays are synthetic and reported separately by the fixture counters.",
    })}\n`);

    const configuredPath = process.env.KIAKIA_PROFILE_OUTPUT;
    const tracePath = configuredPath
      ? resolve(process.cwd(), configuredPath)
      : testInfo.outputPath("chrome-execution-trace.json.gz");
    await mkdir(dirname(tracePath), { recursive: true });
    await writeFile(tracePath, gzipSync(Buffer.from(JSON.stringify({ traceEvents }))));
    process.stdout.write(`Kiakia Chrome trace saved: ${tracePath}\n`);
  } finally {
    await stopTracing();
    await cdp.detach().catch(() => undefined);
  }
});

test("profiles filtered results on a throttled mobile browser", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await installBrowserProfile(page);
  const fixture = await installPublicBrowseFixtures(page);
  fixture.setDelay("home", 700);
  fixture.setDelay("filter", 1_200);

  const cdp = await context.newCDPSession(page);
  const traceEvents: Array<Record<string, unknown>> = [];
  cdp.on("Tracing.dataCollected", ({ value }: { value: Array<Record<string, unknown>> }) => {
    traceEvents.push(...value);
  });
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 180,
    downloadThroughput: (750 * 1024) / 8,
    uploadThroughput: (250 * 1024) / 8,
    connectionType: "cellular3g",
  });
  await cdp.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler,v8.execute,blink.user_timing",
    options: "sampling-frequency=1000",
    transferMode: "ReportEvents",
  });
  let tracingStopped = false;
  const stopTracing = async () => {
    if (tracingStopped) return;
    const complete = new Promise<void>((resolveComplete) => {
      cdp.once("Tracing.tracingComplete", () => resolveComplete());
    });
    await cdp.send("Tracing.end").catch(() => undefined);
    await Promise.race([complete, new Promise<void>((resolveComplete) => setTimeout(resolveComplete, 10_000))]);
    tracingStopped = true;
  };

  try {
    await page.goto("/home", { waitUntil: "domcontentloaded" });
    await expect(searchBox(page)).toBeVisible();
    await expect(page.getByText("Browse", { exact: true }).first()).toBeVisible();

    const filterResponse = page.waitForResponse((response) =>
      response.url().includes("/api/public/browse/home/filter") && response.url().includes("open=1"),
    );
    await page.locator("#home-filter-chips-rail").getByRole("link", { name: /Open now/ }).click();
    await expect(page).toHaveURL(/open=1/);
    await expect(page.locator("#vendor-results [role=status]")).toContainText("Finding matching kitchens");
    const response = await filterResponse;
    expect(response.ok()).toBe(true);
    await expect(page.locator("#vendor-results [role=status]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator("#vendor-results").getByRole("heading", { name: "Kitchens" })).toBeVisible();
    await expect(vendorLink(page, "The Place")).toBeVisible();
    await expect(vendorLink(page, "Smoky Yard")).toHaveCount(0);
    const filteredInteractionMs = await page.evaluate(() => {
      const profile = (window as Window & { __kiakiaProfile?: ProfileSnapshot }).__kiakiaProfile;
      const startedAt = profile?.interactionStarts["filter-click-to-fresh-results"];
      if (startedAt === undefined || !profile) return null;
      const durationMs = performance.now() - startedAt;
      if (!profile.interactions.some((entry) => entry.name === "filter-click-to-fresh-results")) {
        performance.measure("filter-click-to-fresh-results", { start: startedAt, end: performance.now() });
        profile.interactions.push({ name: "filter-click-to-fresh-results", durationMs, route: `${location.pathname}${location.search}` });
      }
      return Math.round(durationMs * 10) / 10;
    });
    await page.waitForTimeout(100);
    await stopTracing();
    const navigationMetrics = await readNavigationMetrics(page);
    const browserProfile = await page.evaluate(() => {
      const state = (window as Window & { __kiakiaProfile?: ProfileSnapshot }).__kiakiaProfile;
      return {
        interactions: state?.interactions ?? [],
        longTasks: state?.longTasks ?? [],
        eventTimings: state?.eventTimings ?? [],
        storageCalls: state?.storageCalls ?? [],
        cacheSerializationCalls: state?.cacheSerializationCalls ?? [],
      };
    });
    const cdpMetrics = await readCdpMetrics(cdp);

    process.stdout.write(`${JSON.stringify({
      event: "kiakia_fixture_mobile_execution_profile",
      label: process.env.KIAKIA_PROFILE_LABEL ?? "local",
      network: "3G fixture: 180 ms RTT, 750 Kbps down, 250 Kbps up; 4x CPU slowdown",
      synthetic_home_delay_ms: 700,
      synthetic_filter_delay_ms: 1_200,
      navigation: navigationMetrics,
      filter_click_to_fresh_results_ms: filteredInteractionMs,
      cdp_metrics: cdpMetrics,
      filter_completed_before_ready_assertion: fixture.counters.filters === 1,
      browser_profile: summarizeBrowserProfile(browserProfile),
      trace: summarizeTrace(traceEvents),
      trace_event_count: traceEvents.length,
      note: "Filtered readiness requires the fresh response, removal of the pending status, and the expected open-only results.",
    })}\n`);

    const configuredPath = process.env.KIAKIA_MOBILE_PROFILE_OUTPUT;
    const tracePath = configuredPath
      ? resolve(process.cwd(), configuredPath)
      : testInfo.outputPath("chrome-mobile-execution-trace.json.gz");
    await mkdir(dirname(tracePath), { recursive: true });
    await writeFile(tracePath, gzipSync(Buffer.from(JSON.stringify({ traceEvents }))));
    process.stdout.write(`Kiakia mobile Chrome trace saved: ${tracePath}\n`);
  } finally {
    await stopTracing();
    await cdp.detach().catch(() => undefined);
    await context.close();
  }
});

test("signed-in notifications keep their unread marker and open on the first click", async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  await page.route("http://localhost:54321/rest/v1/notifications**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.routeWebSocket("ws://localhost:54321/**", (socket) => socket.close());
  const fixture = await installPublicBrowseFixtures(page, {
    bootstrapSnapshot: {
      userId: "f4300000-0000-4000-8000-000000000001",
      cart: null,
      lines: [],
      unreadCount: 2,
      addressLabel: "Fixture address",
    },
  });

  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();
  await expect.poll(() => fixture.counters.completedBootstrap).toBe(1);
  const notificationButton = page.getByRole("button", { name: "Notifications, 2 unread" });
  await expect(notificationButton).toBeVisible();
  await notificationButton.click();
  await expect(notificationButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText(/Nothing here yet/)).toBeVisible();

  await context.close();
});

type ProfileSnapshot = {
  interactions: Array<{ name: string; durationMs: number; route?: string }>;
  longTasks: Array<{ startTime: number; duration: number }>;
  eventTimings: Array<{ name: string; duration: number; processingStart: number; startTime: number }>;
  storageCalls: Array<{ method: string; durationMs: number; key?: string }>;
  cacheSerializationCalls: Array<{ method: string; durationMs: number; candidateCount?: number; serializedChars?: number }>;
  interactionStarts: Record<string, number>;
};

async function readNavigationMetrics(page: Page) {
  return page.evaluate(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return navigation ? {
      type: navigation.type,
      responseStartMs: Math.round(navigation.responseStart * 10) / 10,
      domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd * 10) / 10,
      loadMs: Math.round(navigation.loadEventEnd * 10) / 10,
      transferSize: navigation.transferSize,
    } : null;
  });
}

async function readClientResources(page: Page) {
  return page.evaluate(() => {
    const scripts = performance.getEntriesByType("resource")
      .filter((entry) => entry.name.includes(".js"))
      .map((entry) => {
        const resource = entry as PerformanceResourceTiming;
        const url = new URL(resource.name);
        return {
          path: url.pathname,
          transferSize: resource.transferSize,
          encodedBodySize: resource.encodedBodySize,
          decodedBodySize: resource.decodedBodySize,
          durationMs: Math.round(resource.duration * 10) / 10,
        };
      });
    return {
      scriptCount: scripts.length,
      scriptPaths: scripts.map((script) => script.path),
      transferBytes: scripts.reduce((sum, script) => sum + script.transferSize, 0),
      encodedBytes: scripts.reduce((sum, script) => sum + script.encodedBodySize, 0),
      decodedBytes: scripts.reduce((sum, script) => sum + script.decodedBodySize, 0),
      largestScripts: [...scripts].sort((left, right) => right.decodedBodySize - left.decodedBodySize).slice(0, 12),
    };
  });
}

async function readSupabaseRootChunkPaths() {
  const distDir = process.env.NEXT_DIST_DIR ?? ".next-fixture-performance";
  const appDir = resolve(process.cwd(), distDir);
  const manifestPath = resolve(appDir, "server", "app", "(customer)", "home", "page_client-reference-manifest.js");
  const source = await readFile(manifestPath, "utf8");
  const assignmentStart = source.indexOf(" = ", source.indexOf("__RSC_MANIFEST["));
  const assignmentEnd = source.indexOf(";\n", assignmentStart);
  const manifest = JSON.parse(source.slice(assignmentStart + 3, assignmentEnd)) as {
    entryJSFiles: Record<string, string[]>;
  };
  const clientFiles = [...new Set(Object.values(manifest.entryJSFiles).flat())];
  const matches: string[] = [];
  for (const file of clientFiles) {
    if (!file.endsWith(".js")) continue;
    const contents = await readFile(resolve(appDir, file), "utf8");
    if (contents.includes("createBrowserClient") || contents.includes("@supabase/supabase-js")) {
      matches.push(`/_next/${file.replaceAll("\\", "/")}`);
    }
  }
  return matches;
}

async function readCdpMetrics(cdp: CDPSession) {
  const result = await cdp.send("Performance.getMetrics") as { metrics: Array<{ name: string; value: number }> };
  const selected = new Set(["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "JSHeapUsedSize", "Nodes", "Documents"]);
  return Object.fromEntries(result.metrics.filter((metric) => selected.has(metric.name)).map((metric) => [metric.name, metric.value]));
}

async function installBrowserProfile(page: Page) {
  await page.addInitScript(() => {
    const windowWithProfile = window as Window & { __kiakiaProfile?: ProfileSnapshot };
    const profile: ProfileSnapshot = (() => {
      try {
        const previous = sessionStorage.getItem("__kiakia_profile_v1");
        if (previous) return JSON.parse(previous) as ProfileSnapshot;
      } catch { /* A blocked session store should not stop the page from loading. */ }
      return { interactions: [], longTasks: [], eventTimings: [], storageCalls: [], cacheSerializationCalls: [], interactionStarts: {} };
    })();
    windowWithProfile.__kiakiaProfile = profile;
    window.addEventListener("pagehide", () => {
      try {
        sessionStorage.setItem("__kiakia_profile_v1", JSON.stringify(profile));
      } catch { /* Profiling data is best effort. */ }
    });

    const jsonWithStringify = JSON as unknown as {
      stringify: (value: unknown, replacer?: unknown, space?: unknown) => string | undefined;
    };
    const originalStringify = jsonWithStringify.stringify;
    jsonWithStringify.stringify = function (value, replacer, space) {
      const envelope = value as { schema?: unknown; entries?: unknown[] } | null;
      const isCacheEnvelope = envelope?.schema === 2 && Array.isArray(envelope.entries);
      const startedAt = isCacheEnvelope ? performance.now() : 0;
      const serialized = originalStringify.call(JSON, value, replacer as never, space as never);
      if (isCacheEnvelope) {
        profile.cacheSerializationCalls.push({
          method: "JSON.stringify(cache-envelope)",
          durationMs: performance.now() - startedAt,
          candidateCount: envelope.entries?.length ?? 0,
          serializedChars: serialized?.length ?? 0,
        });
      }
      return serialized;
    };

    const encoderPrototype = TextEncoder.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const originalEncode = encoderPrototype.encode;
    encoderPrototype.encode = function (this: TextEncoder, ...args: unknown[]) {
      const startedAt = performance.now();
      try {
        return originalEncode.apply(this, args);
      } finally {
        profile.cacheSerializationCalls.push({ method: "TextEncoder.encode", durationMs: performance.now() - startedAt });
      }
    };

    const initialNavigationStart = performance.now();
    const initialReady = () => {
      const results = document.querySelector("#vendor-results");
      return Boolean(
        document.querySelector('input[type="search"]') &&
        results?.querySelector('a[href^="/vendors/"]') &&
        !results.querySelector('[role="status"]'),
      );
    };
    const initialDeadline = initialNavigationStart + 30_000;
    const markInitialReady = () => {
      if (initialReady()) {
        performance.measure("navigation-to-home-content", { start: 0, end: performance.now() });
        profile.interactions.push({ name: "navigation-to-home-content", durationMs: performance.now(), route: `${location.pathname}${location.search}` });
      } else if (performance.now() < initialDeadline) {
        requestAnimationFrame(markInitialReady);
      }
    };
    requestAnimationFrame(markInitialReady);

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.entryType === "longtask") profile.longTasks.push({ startTime: entry.startTime, duration: entry.duration });
        }
      }).observe({ type: "longtask", buffered: true });
    } catch { /* Long Task API is not available in every browser build. */ }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const event = entry as PerformanceEventTiming;
          if (event.duration > 0) profile.eventTimings.push({
            name: event.name,
            duration: event.duration,
            processingStart: event.processingStart,
            startTime: event.startTime,
          });
        }
      }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit & { durationThreshold: number });
    } catch { /* Event Timing API is not available in every browser build. */ }

    const storagePrototype = Storage.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const method of ["getItem", "setItem", "removeItem"]) {
      const original = storagePrototype[method];
      storagePrototype[method] = function (this: Storage, ...args: unknown[]) {
        const started = performance.now();
        try {
          return original.apply(this, args);
        } finally {
          if (this === window.localStorage) {
            profile.storageCalls.push({ method, durationMs: performance.now() - started, key: String(args[0] ?? "") });
          }
        }
      };
    }

    const mark = (name: string) => performance.mark(name);
    const measure = (name: string, startedAt: number) => {
      const durationMs = performance.now() - startedAt;
      performance.measure(name, { start: startedAt, end: performance.now() });
      profile.interactions.push({ name, durationMs, route: `${location.pathname}${location.search}` });
    };
    const waitFor = (name: string, startedAt: number, ready: () => boolean, timeoutMs = 20_000) => {
      const deadline = performance.now() + timeoutMs;
      const check = () => {
        if (ready()) {
          measure(name, startedAt);
          return;
        }
        if (performance.now() < deadline) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    };

    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const categoryLink = target.closest<HTMLAnchorElement>("#home-categories-rail a[href]");
      const category = categoryLink ? new URL(categoryLink.href).searchParams.get("category") : null;
      if (category && categoryLink) {
        const startedAt = performance.now();
        mark("kiakia:category:input");
        waitFor("category-input-to-fresh-results", startedAt, () => {
          const results = document.querySelector("#vendor-results");
          return window.location.search.includes(`category=${encodeURIComponent(category)}`) &&
            !results?.querySelector('[role="status"]') &&
            Boolean(results?.querySelector('a[href^="/vendors/"]'));
        });
      }
      const filterLink = target.closest<HTMLAnchorElement>("#home-filter-chips-rail a[href]");
      if (filterLink && new URL(filterLink.href).searchParams.get("open") === "1") {
        const startedAt = performance.now();
        mark("kiakia:filter:input");
        profile.interactionStarts["filter-click-to-fresh-results"] = startedAt;
        waitFor("filter-click-to-fresh-results", startedAt, () => {
          const results = document.querySelector("#vendor-results");
          return new URLSearchParams(window.location.search).get("open") === "1" &&
            !results?.querySelector('[role="status"]') &&
            Boolean(results?.querySelector('a[href^="/vendors/"]'));
        });
      }
    }, true);

    let searchTimer = 0;
    document.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "search") return;
      const startedAt = performance.now();
      const query = target.value.trim().toLowerCase();
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        if (!query) return;
        mark("kiakia:search:input");
        waitFor("search-input-to-fresh-results", startedAt, () => {
          const results = document.querySelector("#vendor-results");
          return new URLSearchParams(window.location.search).get("q")?.toLowerCase() === query &&
            !results?.querySelector('[role="status"]') &&
            Boolean(results?.querySelector('a[href^="/vendors/"]'));
        });
      }, 80);
    }, true);

    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const vendorLink = target.closest<HTMLAnchorElement>('a[href^="/vendors/"]');
      if (!vendorLink) return;
      const startedAt = performance.now();
      mark("kiakia:vendor-open:input");
      waitFor("vendor-click-to-menu-ready", startedAt, () =>
        window.location.pathname === new URL(vendorLink.href).pathname &&
        document.querySelector('[data-vendor-menu-ready="true"]') !== null,
      );
    }, true);
  });
}

function summarizeBrowserProfile(profile: Partial<ProfileSnapshot>) {
  const storageCalls = profile.storageCalls ?? [];
  const longTasks = profile.longTasks ?? [];
  const eventTimings = profile.eventTimings ?? [];
  return {
    interactions: (profile.interactions ?? []).map((sample) => ({ name: sample.name, duration_ms: round(sample.durationMs), route: sample.route })),
    long_task_count: longTasks.length,
    long_tasks_over_50ms: longTasks.filter((task) => task.duration >= 50).length,
    longest_long_task_ms: round(Math.max(0, ...longTasks.map((task) => task.duration))),
    event_timing_samples: eventTimings.length,
    slowest_event_ms: round(Math.max(0, ...eventTimings.map((entry) => entry.duration))),
    local_storage_calls: storageCalls.length,
    local_storage_total_ms: round(storageCalls.reduce((sum, call) => sum + call.durationMs, 0)),
    local_storage_max_ms: round(Math.max(0, ...storageCalls.map((call) => call.durationMs))),
    cache_serialization_calls: (profile.cacheSerializationCalls ?? []).length,
    cache_serialization_total_ms: round((profile.cacheSerializationCalls ?? []).reduce((sum, call) => sum + call.durationMs, 0)),
    cache_serialization_max_ms: round(Math.max(0, ...(profile.cacheSerializationCalls ?? []).map((call) => call.durationMs))),
    cache_json_envelope_calls: (profile.cacheSerializationCalls ?? []).filter((call) => call.method === "JSON.stringify(cache-envelope)").length,
    cache_text_encoder_calls: (profile.cacheSerializationCalls ?? []).filter((call) => call.method === "TextEncoder.encode").length,
    cache_json_serialized_chars: (profile.cacheSerializationCalls ?? []).reduce((sum, call) => sum + (call.serializedChars ?? 0), 0),
  };
}

function summarizeTrace(events: Array<Record<string, unknown>>) {
  const durations = events
    .filter((event) => typeof event.name === "string" && typeof event.dur === "number")
    .map((event) => ({ name: String(event.name), durationMs: Number(event.dur) / 1_000 }))
    .filter((event) => event.durationMs >= 1);
  const longTasks = durations.filter((event) => ["RunTask", "Task"].includes(event.name) && event.durationMs >= 50);
  const scripting = durations.filter((event) => ["FunctionCall", "EvaluateScript", "CompileScript", "v8.compile"].includes(event.name));
  const layoutPaint = durations.filter((event) => ["UpdateLayoutTree", "Layout", "PrePaint", "Paint"].includes(event.name));
  return {
    long_task_count: longTasks.length,
    longest_long_task_ms: round(Math.max(0, ...longTasks.map((event) => event.durationMs))),
    script_event_count: scripting.length,
    script_event_total_ms: round(scripting.reduce((sum, event) => sum + event.durationMs, 0)),
    layout_paint_event_count: layoutPaint.length,
    layout_paint_total_ms: round(layoutPaint.reduce((sum, event) => sum + event.durationMs, 0)),
    top_main_thread_events: [...durations]
      .sort((left, right) => right.durationMs - left.durationMs)
      .slice(0, 8)
      .map((event) => ({ name: event.name, duration_ms: round(event.durationMs) })),
  };
}

function searchBox(page: Page) {
  return page.getByRole("searchbox");
}

function vendorLink(page: Page, name: string) {
  return page.getByRole("link", { name: new RegExp(name, "i") }).filter({ has: page.locator("img") }).first();
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}
