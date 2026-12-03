import { expect, test, type Page } from "@playwright/test";
import { installPublicBrowseFixtures } from "./support/public-browse-perf-fixtures";

interface RenderSample {
  id: string;
  phase: "mount" | "update" | "nested-update";
  actualDuration: number;
  baseDuration: number;
  startTime: number;
  commitTime: number;
}

declare global {
  interface Window {
    __kiakiaReactRenderProfiles?: RenderSample[];
  }
}

test("profiles React render subtrees during cached category and vendor navigation", async ({ page }, testInfo) => {
  test.skip(process.env.KIAKIA_FIXTURE_REACT_PROFILE !== "1", "Run with --react-profile to enable Next's profiling build.");
  test.setTimeout(180_000);

  const fixture = await installPublicBrowseFixtures(page);
  fixture.setDelay("filter", 120);
  fixture.setDelay("menu", 120);
  await installInteractionTimingProbe(page);
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(vendorLink(page, "The Place")).toBeVisible();

  const rice = page.locator("#home-categories-rail").getByRole("link", { name: "Rice Dishes" });
  const all = page.locator("#home-categories-rail").getByRole("link", { name: "All", exact: true });

  // Prime the category cache, then profile only cache hits.
  await rice.click();
  await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
  await all.click();
  await expect(vendorLink(page, "The Place")).toBeVisible();

  const pressFeedbackSamples: Array<{ latencyMs: number; active: boolean; scale: number }> = [];
  for (let sample = 0; sample < 5; sample += 1) {
    const press = await measurePressedFeedback(page, rice);
    expect(press.active).toBe(true);
    expect(press.scale, JSON.stringify(press)).toBeLessThan(1);
    pressFeedbackSamples.push({
      latencyMs: press.latencyMs,
      active: press.active,
      scale: press.scale,
    });
    await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
    await all.click();
    await expect(vendorLink(page, "The Place")).toBeVisible();
  }

  const categorySamples: Array<{
    readyMs: number | null;
    feedbackMs: number | null;
    navigationMs: number | null;
    profiles: RenderSample[];
    feedbackEvents: unknown[];
  }> = [];
  for (let sample = 0; sample < 5; sample += 1) {
    await page.evaluate(() => { window.__kiakiaReactRenderProfiles = []; });
    await rice.click();
    await expect(page.locator("#vendor-results")).toContainText("Rice Dishes kitchens");
    await page.waitForTimeout(40);
    const result = await readInteractionSnapshot(page, "category");
    categorySamples.push(result);
    await all.click();
    await expect(vendorLink(page, "The Place")).toBeVisible();
  }
  expect(fixture.counters.filters).toBe(1);

  const vendor = vendorLink(page, "The Place");
  await vendor.focus();
  await expect(vendor).toHaveAttribute("data-intent-prefetch-enabled", "true");
  await expect.poll(() => fixture.counters.completedMenusBySlug["fixture-the-place"] ?? 0).toBeGreaterThan(0);
  const menuRequestsBeforeClick = fixture.counters.menus["fixture-the-place"] ?? 0;
  await page.evaluate(() => { window.__kiakiaReactRenderProfiles = []; });
  await vendor.click();
  await expect(page.locator('[data-vendor-menu-ready="true"]')).toBeVisible();
  await page.waitForTimeout(40);
  const vendorSnapshot = await readInteractionSnapshot(page, "vendor");

  const report = {
    event: "kiakia_fixture_react_profile",
    environment: {
      build: "Next production profiling build (--profile)",
      browser: testInfo.project.name || "chromium",
      viewport: testInfo.project.use?.viewport ?? null,
      userAgent: await page.evaluate(() => navigator.userAgent),
      cpuCores: await page.evaluate(() => navigator.hardwareConcurrency),
      network: "local fixture; desktop viewport; no CPU/network throttle",
      fixtureDelayMs: { filter: 120, menu: 120 },
      categoryCacheState: "primed; 5 repeats; no additional filter request",
    },
    category: {
      samples: categorySamples.length,
      immediateFeedback: summarize(categorySamples.flatMap((sample) => sample.feedbackMs === null ? [] : [sample.feedbackMs])),
      pointerDownToPressedState: {
        timing: summarize(pressFeedbackSamples.map((sample) => sample.latencyMs)),
        samples: pressFeedbackSamples,
      },
      inputToReady: summarize(categorySamples.flatMap((sample) => sample.readyMs === null ? [] : [sample.readyMs])),
      reactSubtrees: summarizeProfiles(categorySamples.flatMap((sample) => sample.profiles)),
      eventTiming: categorySamples.flatMap((sample) => sample.feedbackEvents),
      additionalFilterRequests: fixture.counters.filters - 1,
    },
    vendorNavigation: {
      inputToReadyMs: vendorSnapshot.readyMs,
      inputToNavigationMs: vendorSnapshot.navigationMs,
      reactSubtrees: summarizeProfiles(vendorSnapshot.profiles),
      eventTiming: vendorSnapshot.feedbackEvents,
      additionalMenuRequests: (fixture.counters.menus["fixture-the-place"] ?? 0) - menuRequestsBeforeClick,
    },
    caveat: "React Profiler durations come from a profiling build and are separate from normal production timing runs.",
  };

  const body = Buffer.from(JSON.stringify(report, null, 2));
  await testInfo.attach("react-profile.json", { body, contentType: "application/json" });
  process.stdout.write(`${JSON.stringify(report)}\n`);
});

function vendorLink(page: Page, name: string) {
  return page.locator("#vendor-results a[data-intent-prefetch-enabled]").filter({ hasText: name }).first();
}

async function measurePressedFeedback(page: Page, link: ReturnType<Page["locator"]>) {
  const box = await link.boundingBox();
  if (!box) throw new Error("Category control was not visible for the press feedback measurement");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => performance.mark("phase6:press-start"));
  await page.mouse.down();
  const result = await page.evaluate((unpressedWidth) => new Promise<{
    latencyMs: number;
    active: boolean;
    scale: number;
    rectScale: number;
    cssScale: string;
    transform: string;
    className: string;
    categoryRailMatch: boolean;
    activeRuleLoaded: boolean;
  }>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const link = [...document.querySelectorAll<HTMLAnchorElement>("#home-categories-rail a[href]")]
        .find((anchor) => anchor.href.includes("category=rice_dishes"));
      if (!link) throw new Error("Rice category link was not found during the press measurement");
      const start = performance.getEntriesByName("phase6:press-start").at(-1)?.startTime ?? performance.now();
      const style = getComputedStyle(link);
      const cssScale = Number.parseFloat(style.scale);
      const matrix = new DOMMatrixReadOnly(style.transform);
      const activeRuleLoaded = [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some((rule) =>
            "selectorText" in rule && rule.selectorText === "#home-categories-rail a:active",
          );
        } catch {
          return false;
        }
      });
      const scale = Number.isFinite(cssScale) && cssScale < 1
        ? cssScale
        : Math.hypot(matrix.m11, matrix.m12);
      const rectScale = link.getBoundingClientRect().width / unpressedWidth;
      resolve({
        latencyMs: Math.round((performance.now() - start) * 10) / 10,
        active: link.matches(":active"),
        scale: Math.min(Number.isFinite(scale) ? scale : 1, rectScale),
        rectScale,
        cssScale: style.scale,
        transform: style.transform,
        className: link.className,
        categoryRailMatch: link.matches("#home-categories-rail a:active"),
        activeRuleLoaded,
      });
    }));
  }), box.width);
  await page.mouse.up();
  return result;
}

async function installInteractionTimingProbe(page: Page) {
  await page.addInitScript(() => {
    const rows: Array<Record<string, unknown>> = [];
    Object.defineProperty(window, "__kiakiaPhase6EventTiming", { value: rows, configurable: false });
    const interactions: Array<Record<string, unknown>> = [];
    Object.defineProperty(window, "__kiakiaPhase6Interactions", { value: interactions, configurable: false });

    const checkReadiness = (interaction: {
      area: "category" | "vendor";
      startedAt: number;
      categoryHref?: string;
      categoryLabel?: string;
      vendorPath?: string;
      feedbackAt?: number;
      navigationAt?: number;
      readyAt?: number;
      expiresAt: number;
    }) => {
      if (performance.now() > interaction.expiresAt) return;
      if (interaction.area === "category") {
        const selected = interaction.categoryHref
          ? [...document.querySelectorAll<HTMLAnchorElement>("#home-categories-rail a[href]")]
            .find((anchor) => anchor.getAttribute("href") === interaction.categoryHref) ?? null
          : null;
        const selectedNow = selected?.getAttribute("aria-current") === "page";
        if (selectedNow && interaction.feedbackAt === undefined) {
          requestAnimationFrame(() => {
            interaction.feedbackAt = performance.now();
            performance.mark("phase6:category:feedback");
          });
        }
        const expectedSearch = interaction.categoryHref
          ? new URL(interaction.categoryHref, location.href).search
          : "";
        const locationMatches = location.search === expectedSearch;
        const categoryKey = interaction.categoryHref
          ? new URL(interaction.categoryHref, location.href).searchParams.get("category")
          : null;
        const hasMatchingContent = Boolean(
          locationMatches && document.querySelector("#vendor-results a[href^='/vendors/']") &&
          (categoryKey
            ? interaction.categoryLabel && [...document.querySelectorAll("#vendor-results h2")]
              .some((heading) => heading.textContent?.includes(`${interaction.categoryLabel} kitchens`))
            : true),
        );
        if (hasMatchingContent && interaction.readyAt === undefined) {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            interaction.readyAt = performance.now();
            performance.mark("phase6:category:ready");
          }));
        }
      } else {
        if (interaction.vendorPath && location.pathname === interaction.vendorPath && interaction.navigationAt === undefined) {
          interaction.navigationAt = performance.now();
          performance.mark("phase6:vendor:navigation");
        }
        if (document.querySelector('[data-vendor-menu-ready="true"]') && interaction.readyAt === undefined) {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            interaction.readyAt = performance.now();
            performance.mark("phase6:vendor:ready");
          }));
        }
      }
      const waitingForFeedback = interaction.area === "category" && interaction.feedbackAt === undefined;
      if (waitingForFeedback || interaction.readyAt === undefined) requestAnimationFrame(() => checkReadiness(interaction));
    };

    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const categoryLink = event.target.closest<HTMLAnchorElement>("#home-categories-rail a[href]");
      const vendorLink = event.target.closest<HTMLAnchorElement>("#vendor-results a[href^='/vendors/']");
      if (!categoryLink && !vendorLink) return;
      const startedAt = performance.now();
      const interaction = categoryLink
        ? {
          area: "category" as const,
          startedAt,
          categoryHref: categoryLink.getAttribute("href") ?? undefined,
          categoryLabel: categoryLink.textContent?.trim() ?? undefined,
          expiresAt: startedAt + 30_000,
        }
        : {
          area: "vendor" as const,
          startedAt,
          vendorPath: new URL(vendorLink!.href).pathname,
          expiresAt: startedAt + 30_000,
        };
      interactions.push(interaction);
      performance.mark(`phase6:${interaction.area}:start`);
      requestAnimationFrame(() => checkReadiness(interaction));
    }, true);

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const timing = entry as PerformanceEventTiming & { presentationTime?: number; interactionId?: number };
          const target = timing.target instanceof Element ? timing.target.closest("#home-categories-rail, #vendor-results") : null;
          if (!target) continue;
          rows.push({
            name: timing.name,
            startTime: timing.startTime,
            durationMs: timing.duration,
            inputToPresentationMs: timing.presentationTime ? timing.presentationTime - timing.startTime : null,
            processingStartMs: timing.processingStart,
            processingEndMs: timing.processingEnd,
            interactionId: timing.interactionId ?? null,
            area: target.id,
          });
        }
      }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit & { durationThreshold: number });
    } catch { /* Event Timing is optional; Profiler and browser marks remain available. */ }
  });
}

async function readInteractionSnapshot(page: Page, area: "category" | "vendor") {
  return page.evaluate((selectedArea) => {
    const records = window.__kiakiaReactRenderProfiles ?? [];
    const interactions = (window as Window & { __kiakiaPhase6Interactions?: Array<{
      area: "category" | "vendor";
      startedAt: number;
      feedbackAt?: number;
      navigationAt?: number;
      readyAt?: number;
    }> }).__kiakiaPhase6Interactions ?? [];
    const latest = interactions.filter((entry) => entry.area === selectedArea).at(-1);
    const eventTiming = (window as Window & { __kiakiaPhase6EventTiming?: Array<Record<string, unknown>> }).__kiakiaPhase6EventTiming ?? [];
    const activeEventTiming = latest
      ? eventTiming.filter((entry) => typeof entry.startTime === "number" && entry.startTime >= latest.startedAt)
      : [];
    return {
      readyMs: latest?.readyAt === undefined ? null : latest.readyAt - latest.startedAt,
      feedbackMs: latest?.feedbackAt === undefined ? null : latest.feedbackAt - latest.startedAt,
      navigationMs: latest?.navigationAt === undefined ? null : latest.navigationAt - latest.startedAt,
      profiles: [...records],
      feedbackEvents: activeEventTiming,
    };
  }, area);
}

function summarize(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    count: sorted.length,
    p50Ms: round(sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0),
    p95Ms: round(sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0),
    worstMs: round(sorted.at(-1) ?? 0),
  };
}

function summarizeProfiles(samples: RenderSample[]) {
  const groups = new Map<string, RenderSample[]>();
  for (const sample of samples) {
    const group = groups.get(sample.id) ?? [];
    group.push(sample);
    groups.set(sample.id, group);
  }
  return [...groups.entries()].map(([id, records]) => ({
    id,
    commits: records.length,
    totalActualDurationMs: Math.round(records.reduce((sum, record) => sum + record.actualDuration, 0) * 10) / 10,
    maxActualDurationMs: Math.round(Math.max(...records.map((record) => record.actualDuration)) * 10) / 10,
    totalBaseDurationMs: Math.round(records.reduce((sum, record) => sum + record.baseDuration, 0) * 10) / 10,
    phases: records.map((record) => record.phase),
  }));
}
