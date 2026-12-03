import { expect, test } from "@playwright/test";
import { assertLocalStack } from "../support/cycle-env";
import { localCustomerBrowseFixture as fixture } from "../support/customer-browse-fixtures";

test("prefetched public vendor menu is reused on navigation and revisit", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  assertLocalStack();

  const appBaseUrl = String(testInfo.project.use.baseURL ?? process.env.E2E_BASE_URL ?? "http://localhost:3100");
  const appHost = new URL(appBaseUrl).hostname;
  expect(["localhost", "127.0.0.1", "::1", "[::1]"], "browse-cache E2E must use the local app").toContain(appHost);

  const appOrigin = new URL(appBaseUrl).origin;
  const menuReadRequests: string[] = [];
  const menuReadHadCookie: boolean[] = [];
  let completedMenuReads = 0;
  const categoryFilterRequests: string[] = [];
  const categoryFilterResponses: Array<{ status: number; durationMs: number }> = [];
  const categoryRequestStarts = new Map<object, number>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === appOrigin &&
      url.pathname === `/api/public/browse/vendors/${fixture.vendor.slug}` &&
      request.method() === "GET"
    ) {
      menuReadRequests.push(url.pathname + url.search);
      menuReadHadCookie.push(Boolean(request.headers().cookie));
    }
    if (url.origin === appOrigin && url.pathname === "/api/public/browse/home/filter") {
      categoryFilterRequests.push(url.pathname + url.search);
      categoryRequestStarts.set(request, performance.now());
    }
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === appOrigin && url.pathname === "/api/public/browse/home/filter") {
      const startedAt = categoryRequestStarts.get(response.request());
      if (startedAt !== undefined) {
        categoryFilterResponses.push({ status: response.status(), durationMs: performance.now() - startedAt });
      }
    }
    if (
      url.origin === appOrigin &&
      url.pathname === `/api/public/browse/vendors/${fixture.vendor.slug}` &&
      response.request().method() === "GET" &&
      response.status() === 200
    ) {
      completedMenuReads += 1;
    }
  });

  await page.goto("/login");
  await page.getByLabel("Email Address").fill(fixture.customer.email);
  await page.getByLabel("Password", { exact: true }).fill(fixture.customer.password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/, { timeout: 15_000 });

  const vendorLink = page.locator(`a[data-home-vendor-prefetch][href*="/vendors/${fixture.vendor.slug}"]`).first();
  await expect(vendorLink).toBeVisible({ timeout: 15_000 });
  await vendorLink.scrollIntoViewIfNeeded();
  await vendorLink.hover();

  // Home's visible-card prefetch should download public menu data before the
  // customer opens the vendor. This is a database read against the throwaway
  // stack only; the test never writes fixture rows.
  await expect.poll(() => completedMenuReads, { timeout: 10_000 }).toBeGreaterThan(0);
  const prefetchMenuReadCount = menuReadRequests.length;
  expect(menuReadHadCookie.every((hasCookie) => !hasCookie)).toBe(true);

  const firstClickStartedAt = await page.evaluate(() => performance.now());
  await vendorLink.click();
  await expect(page).toHaveURL(new RegExp(`/vendors/${fixture.vendor.slug}(?:\\?.*)?$`));
  await expect(page.getByRole("heading", { name: fixture.vendor.name }).first()).toBeVisible();
  await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: fixture.vendor.firstMenuItem }).first()).toBeVisible();
  const firstMenuReadyMs = await page.evaluate((startedAt) => performance.now() - startedAt, firstClickStartedAt);
  const menuReadCountAfterFirstOpen = menuReadRequests.length;

  // Reload destroys the in-memory cache. The same context keeps localStorage,
  // so a return through Home checks the persisted public browse cache path.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: fixture.vendor.firstMenuItem }).first()).toBeVisible();
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
  const returningVendorLink = page.locator(`a[data-home-vendor-prefetch][href*="/vendors/${fixture.vendor.slug}"]`).first();
  await expect(returningVendorLink).toBeVisible({ timeout: 15_000 });
  await returningVendorLink.scrollIntoViewIfNeeded();

  // A stale entry may already be refreshing in the background after reload.
  // The navigation itself must not start another request or wait for it.
  const menuReadCountBeforeRevisit = menuReadRequests.length;
  const revisitStartedAt = await page.evaluate(() => performance.now());
  await returningVendorLink.click();
  await expect(page).toHaveURL(new RegExp(`/vendors/${fixture.vendor.slug}(?:\\?.*)?$`));
  await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: fixture.vendor.firstMenuItem }).first()).toBeVisible();
  const revisitMenuReadyMs = await page.evaluate((startedAt) => performance.now() - startedAt, revisitStartedAt);
  const menuReadCountAfterRevisit = menuReadRequests.length;

  expect(menuReadCountAfterFirstOpen).toBe(prefetchMenuReadCount);
  expect(menuReadCountAfterRevisit).toBe(menuReadCountBeforeRevisit);

  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
  const categoryLink = page.locator("#home-categories-rail a[href*='category=']").first();
  let categorySwitchReadyMs: number | null = null;
  const warmCategorySwitchSamples: number[] = [];
  let warmCategoryFilterRequestCount = 0;
  if (await categoryLink.count()) {
    const categoryLabel = (await categoryLink.innerText()).trim();
    const categoryStartedAt = await page.evaluate(() => performance.now());
    await categoryLink.click();
    await expect(page).toHaveURL(/category=/);
    await expect(page.locator("#vendor-results")).toContainText(`${categoryLabel} kitchens`, { timeout: 15_000 });
    categorySwitchReadyMs = await page.evaluate((startedAt) => performance.now() - startedAt, categoryStartedAt);

    // Revisit the same filter result from the in-memory query cache. The first
    // switch warms its exact state+filter key; subsequent switches should show
    // it without waiting for a new API response.
    const requestsBeforeWarmSwitches = categoryFilterRequests.length;
    for (let index = 0; index < 5; index += 1) {
      await page.locator("#home-categories-rail a").filter({ hasText: "All" }).click();
      await expect(page).toHaveURL(/\/home(?:\?.*)?$/);
      const startedAt = await page.evaluate(() => performance.now());
      await page.locator(`#home-categories-rail a[href*='category=']`).first().click();
      await expect(page.locator("#vendor-results")).toContainText(`${categoryLabel} kitchens`, { timeout: 3_000 });
      warmCategorySwitchSamples.push(
        await page.evaluate((started) => performance.now() - started, startedAt),
      );
    }
    warmCategoryFilterRequestCount = categoryFilterRequests.length - requestsBeforeWarmSwitches;
    expect(warmCategoryFilterRequestCount).toBe(0);
  }

  process.stdout.write(`${JSON.stringify({
    event: "kiakia_browse_cache_e2e",
    fixture_vendor: fixture.vendor.slug,
    fixture_item: fixture.vendor.firstMenuItem,
    menu_reads_before_open: prefetchMenuReadCount,
    menu_reads_after_first_open: menuReadCountAfterFirstOpen,
    menu_reads_before_revisit: menuReadCountBeforeRevisit,
    menu_reads_after_reload_revisit: menuReadCountAfterRevisit,
    first_menu_ready_ms: Math.round(firstMenuReadyMs * 10) / 10,
    revisit_menu_ready_ms: Math.round(revisitMenuReadyMs * 10) / 10,
    category_switch_ready_ms: categorySwitchReadyMs === null ? null : Math.round(categorySwitchReadyMs * 10) / 10,
    warm_category_switch_samples_ms: warmCategorySwitchSamples.map((value) => Math.round(value * 10) / 10),
    warm_category_filter_requests: warmCategoryFilterRequestCount,
    category_filter_requests: categoryFilterRequests,
    category_filter_response_ms: categoryFilterResponses.map(({ status, durationMs }) => ({
      status,
      duration_ms: Math.round(durationMs * 10) / 10,
    })),
  })}\n`);
});
