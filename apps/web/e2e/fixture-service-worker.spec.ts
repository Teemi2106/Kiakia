import { expect, test } from "@playwright/test";
import { installPublicBrowseFixtures } from "./support/public-browse-perf-fixtures";

test.use({ serviceWorkers: "allow" });

test("the worker updates by version and only caches immutable Next assets", async ({ page }) => {
  test.setTimeout(45_000);
  const securityAndHydrationErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/content security policy|hydration failed|hydration error/i.test(message.text())) {
      securityAndHydrationErrors.push(message.text());
    }
  });
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    await caches.open("kiakia-static-fixture-old");
  });

  await installPublicBrowseFixtures(page);
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#home-categories-rail")).toBeVisible();
  await expect(page.locator("a[data-home-vendor-prefetch]").first()).toBeVisible();

  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return registration?.active?.state === "activated";
  }), { timeout: 12_000 }).toBe(true);

  // Open a fresh client after activation so ordinary page asset requests run
  // through the worker with default browser cache semantics.
  const workerPage = await page.context().newPage();
  workerPage.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/content security policy|hydration failed|hydration error/i.test(message.text())) {
      securityAndHydrationErrors.push(message.text());
    }
  });
  await workerPage.goto("/login", { waitUntil: "domcontentloaded" });
  await expect.poll(() => workerPage.evaluate(() => navigator.serviceWorker.controller?.state === "activated"), {
    timeout: 10_000,
  }).toBe(true);
  await workerPage.waitForLoadState("networkidle");
  const workerPageAssets = await workerPage.locator('link[href*="/_next/static/"]').count();
  expect(workerPageAssets).toBeGreaterThan(0);
  await expect.poll(() => workerPage.evaluate(async () => {
    const cache = await caches.open("kiakia-static-v1");
    return (await cache.keys()).length;
  }), { timeout: 10_000 }).toBeGreaterThan(0);

  const inspection = await workerPage.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open("kiakia-static-v1");
    const keys = await cache.keys();
    const entries = await Promise.all(keys.map(async (request) => {
      const response = await cache.match(request);
      return {
        pathname: new URL(request.url).pathname,
        cacheControl: response?.headers.get("cache-control") ?? "",
      };
    }));
    return {
      names,
      entries,
    };
  });

  expect(inspection.names).toContain("kiakia-static-v1");
  expect(inspection.names).not.toContain("kiakia-static-fixture-old");
  expect(inspection.entries.length).toBeLessThanOrEqual(160);
  expect(inspection.entries.length).toBeGreaterThan(0);
  for (const entry of inspection.entries) {
    expect(entry.pathname).toMatch(/^\/_next\/static\//);
    expect(entry.cacheControl).toContain("immutable");
    expect(entry.pathname).not.toMatch(/\/(api|home|vendors)\//);
  }

  const workerSource = await workerPage.evaluate(async () => {
    const response = await fetch("/sw.js", { cache: "no-store" });
    return response.text();
  });
  expect(workerSource).toContain('STATIC_CACHE_PREFIX = "kiakia-static-"');
  expect(workerSource).toContain('url.pathname.startsWith("/_next/static/")');
  expect(workerSource).toContain('cacheControl.includes("immutable")');
  expect(workerSource).toContain('await self.clients.claim()');
  expect(workerSource).not.toMatch(/url\.pathname === "\/home"|url\.pathname\.startsWith\("\/api/);
  expect(securityAndHydrationErrors).toEqual([]);
  await workerPage.close();
});
