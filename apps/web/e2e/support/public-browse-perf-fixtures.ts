import type { Page, Route } from "@playwright/test";

const image = (name: string) => `/assets/demo-menu/${name}`;

const openWeek = Array.from({ length: 7 }, (_, day) => ({
  day,
  isOpen: true,
  opensAt: "00:00",
  closesAt: "23:59",
}));
const closedWeek = openWeek.map((hours) => ({ ...hours, isOpen: false }));

export const publicBrowseVendors = [
  {
    id: "f4000000-0000-4000-8000-000000000001",
    name: "The Place",
    slug: "fixture-the-place",
    category: "rice_dishes",
    avg_prep_mins: 22,
    rating_avg: 4.9,
    rating_count: 121,
    banner_url: image("jollof-grill.jpg"),
    is_accepting_orders: true,
    opening_hours: openWeek,
    state: "FCT",
    location_lat: 9.05,
    location_lng: 7.45,
  },
  {
    id: "f4000000-0000-4000-8000-000000000002",
    name: "Smoky Yard",
    slug: "fixture-smoky-yard",
    category: "grills_bbq",
    avg_prep_mins: 34,
    rating_avg: 4.7,
    rating_count: 88,
    banner_url: image("suya-plantain.jpg"),
    is_accepting_orders: false,
    opening_hours: openWeek,
    state: "FCT",
    location_lat: 9.06,
    location_lng: 7.46,
  },
  {
    id: "f4000000-0000-4000-8000-000000000003",
    name: "Garden Zobo Cafe",
    slug: "fixture-garden-zobo",
    category: "drinks",
    avg_prep_mins: 12,
    rating_avg: 4.4,
    rating_count: 41,
    banner_url: image("egusi-pounded-yam.jpg"),
    is_accepting_orders: true,
    opening_hours: closedWeek,
    state: "Lagos",
    location_lat: 6.52,
    location_lng: 3.38,
  },
] as const;

const menus = {
  "fixture-the-place": {
    vendor: {
      id: publicBrowseVendors[0].id,
      name: publicBrowseVendors[0].name,
      slug: publicBrowseVendors[0].slug,
      category: publicBrowseVendors[0].category,
      description: "Abuja comfort food, prepared fresh to order.",
      bannerUrl: image("jollof-grill.jpg"),
      logoUrl: null,
      ratingAvg: 4.9,
      ratingCount: 121,
      avgPrepMins: 22,
      isAcceptingOrders: true,
      minOrderKobo: 0,
      deliveryRadiusM: 5_000,
      operatingHours: openWeek,
    },
    categories: [
      {
        id: "f4100000-0000-4000-8000-000000000001",
        name: "Rice Dishes",
        items: [
          {
            id: "f4200000-0000-4000-8000-000000000001",
            name: "Fixture Jollof Rice",
            description: "Smoky party rice with grilled chicken.",
            imageUrl: image("jollof-grill.jpg"),
            priceKobo: 2_500_00,
            isAvailable: true,
            optionGroups: [],
          },
          {
            id: "f4200000-0000-4000-8000-000000000002",
            name: "Plantain Rice Bowl",
            description: "Rice, sweet plantain and pepper sauce.",
            imageUrl: image("suya-plantain.jpg"),
            priceKobo: 3_200_00,
            isAvailable: true,
            optionGroups: [],
          },
          {
            id: "f4200000-0000-4000-8000-000000000003",
            name: "Seasonal Rice Special",
            description: "Currently sold out in this fixture.",
            imageUrl: image("egusi-pounded-yam.jpg"),
            priceKobo: 2_900_00,
            isAvailable: false,
            optionGroups: [],
          },
        ],
      },
      {
        id: "f4100000-0000-4000-8000-000000000002",
        name: "Soups",
        items: [
          {
            id: "f4200000-0000-4000-8000-000000000004",
            name: "Egusi and Pounded Yam",
            description: "A hearty bowl with pounded yam.",
            imageUrl: image("egusi-pounded-yam.jpg"),
            priceKobo: 4_500_00,
            isAvailable: true,
            optionGroups: [],
          },
        ],
      },
    ],
  },
  "fixture-smoky-yard": {
    vendor: {
      id: publicBrowseVendors[1].id,
      name: publicBrowseVendors[1].name,
      slug: publicBrowseVendors[1].slug,
      category: publicBrowseVendors[1].category,
      description: "Suya, grills and small chops.",
      bannerUrl: image("suya-plantain.jpg"),
      logoUrl: null,
      ratingAvg: 4.7,
      ratingCount: 88,
      avgPrepMins: 34,
      isAcceptingOrders: false,
      minOrderKobo: 0,
      deliveryRadiusM: 4_000,
      operatingHours: openWeek,
    },
    categories: [
      {
        id: "f4100000-0000-4000-8000-000000000003",
        name: "Grills & BBQ",
        items: [
          {
            id: "f4200000-0000-4000-8000-000000000005",
            name: "Chicken Suya Skewers",
            description: "Peanut-spiced grilled chicken.",
            imageUrl: image("suya-plantain.jpg"),
            priceKobo: 3_800_00,
            isAvailable: true,
            optionGroups: [],
          },
          {
            id: "f4200000-0000-4000-8000-000000000006",
            name: "Grilled Plantain",
            description: "Sweet plantain, charred at the edges.",
            imageUrl: image("suya-plantain.jpg"),
            priceKobo: 1_500_00,
            isAvailable: true,
            optionGroups: [],
          },
        ],
      },
    ],
  },
  "fixture-garden-zobo": {
    vendor: {
      id: publicBrowseVendors[2].id,
      name: publicBrowseVendors[2].name,
      slug: publicBrowseVendors[2].slug,
      category: publicBrowseVendors[2].category,
      description: "House-made drinks and light bites.",
      bannerUrl: image("egusi-pounded-yam.jpg"),
      logoUrl: null,
      ratingAvg: 4.4,
      ratingCount: 41,
      avgPrepMins: 12,
      isAcceptingOrders: true,
      minOrderKobo: 0,
      deliveryRadiusM: 3_000,
      operatingHours: closedWeek,
    },
    categories: [
      {
        id: "f4100000-0000-4000-8000-000000000004",
        name: "Drinks",
        items: [
          {
            id: "f4200000-0000-4000-8000-000000000007",
            name: "Chilled Zobo",
            description: "Hibiscus, ginger and pineapple.",
            imageUrl: image("jollof-grill.jpg"),
            priceKobo: 900_00,
            isAvailable: true,
            optionGroups: [],
          },
        ],
      },
    ],
  },
} as const;

const categoryLabels: Record<string, string> = {
  swallow: "Swallow",
  soups: "Soups",
  rice_dishes: "Rice Dishes",
  beans_dishes: "Beans Dishes",
  pasta_noodles: "Pasta & Noodles",
  swallow_soup_combos: "Swallow & Soup Combos",
  proteins_meat: "Proteins & Meat",
  snacks_small_chops: "Snacks & Small Chops",
  breakfast: "Breakfast",
  grills_bbq: "Grills & BBQ",
  fast_food: "Fast Food",
  sides: "Sides",
  drinks: "Drinks",
  local_specials: "Local & Traditional Specials",
};

type Coverage = { vendorsComplete: boolean; candidateSetComplete: boolean; dishesComplete: boolean };

export type BrowseFixtureControl = {
  counters: {
    bootstrap: number;
    completedBootstrap: number;
    home: number;
    completedHomes: number;
    filters: number;
    menus: Record<string, number>;
    completedMenusBySlug: Record<string, number>;
    completedMenus: number;
    activeMenus: number;
    maxConcurrentMenus: number;
  };
  setDelay(endpoint: "bootstrap" | "home" | "filter" | "menu", delayMs: number): void;
  failNext(endpoint: "home" | "filter" | "menu", count?: number): void;
  setCoverage(coverage: Coverage | undefined): void;
};

export async function installPublicBrowseFixtures(
  page: Page,
  options: { bootstrapSnapshot?: { userId: string; cart: null; lines: []; unreadCount: number; addressLabel: string | null } } = {},
): Promise<BrowseFixtureControl> {
  const delays = new Map<string, number>();
  const failures = new Map<string, number>();
  let coverageOverride: Coverage | undefined;
  const counters = {
    bootstrap: 0,
    completedBootstrap: 0,
    home: 0,
    completedHomes: 0,
    filters: 0,
    menus: {} as Record<string, number>,
    completedMenusBySlug: {} as Record<string, number>,
    completedMenus: 0,
    activeMenus: 0,
    maxConcurrentMenus: 0,
  };

  const delay = async (endpoint: string) => {
    const delayMs = delays.get(endpoint) ?? 0;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  };
  const maybeFail = async (route: Route, endpoint: string) => {
    const count = failures.get(endpoint) ?? 0;
    if (count < 1) return false;
    failures.set(endpoint, count - 1);
    await route.abort("failed");
    return true;
  };

  await page.route("**/api/customer/bootstrap", async (route) => {
    counters.bootstrap += 1;
    await delay("bootstrap");
    counters.completedBootstrap += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ snapshot: options.bootstrapSnapshot ?? null }),
    });
  });

  await page.route("**/api/public/browse/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/public/browse/home") {
      counters.home += 1;
      await delay("home");
      if (await maybeFail(route, "home")) return;
      const dishes = Object.values(menus).flatMap((menu) => menu.categories.flatMap((category) =>
        category.items.filter((item) => item.isAvailable).map((item) => ({
          id: item.id,
          name: item.name,
          image_url: item.imageUrl,
          vendor_id: menu.vendor.id,
        })),
      ));
      counters.completedHomes += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          topRated: publicBrowseVendors.slice(0, 2),
          allVendors: publicBrowseVendors,
          dishes,
        }),
      });
      return;
    }

    if (url.pathname === "/api/public/browse/home/filter") {
      counters.filters += 1;
      await delay("filter");
      if (await maybeFail(route, "filter")) return;
      const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
      const category = url.searchParams.get("category") ?? "";
      const state = url.searchParams.get("state") ?? "";
      const queryCategoryKeys = Object.entries(categoryLabels)
        .filter(([, label]) => q && label.toLowerCase().includes(q))
        .map(([key]) => key);
      const matchingVendorIds = new Set<string>();
      for (const vendor of publicBrowseVendors) {
        const menu = menus[vendor.slug as keyof typeof menus];
        const menuMatches = menu.categories.some((menuCategory) =>
          menuCategory.name.toLowerCase().includes(q) ||
          menuCategory.items.some((item) =>
            item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q),
          ),
        );
        const queryMatches = !q || vendor.name.toLowerCase().includes(q) ||
          vendor.category.toLowerCase().includes(q) || menuMatches || queryCategoryKeys.includes(vendor.category);
        const categoryMatches = !category || vendor.category === category;
        const stateMatches = !state || vendor.state.toLowerCase() === state.toLowerCase();
        const openMatches = url.searchParams.get("open") !== "1" || vendor.is_accepting_orders;
        const quickMatches = url.searchParams.get("quick") !== "1" || vendor.avg_prep_mins < 30;
        if (queryMatches && categoryMatches && stateMatches && openMatches && quickMatches) {
          matchingVendorIds.add(vendor.id);
        }
      }
      const vendors = publicBrowseVendors.filter((vendor) => matchingVendorIds.has(vendor.id));
      vendors.sort(url.searchParams.get("sort") === "rating"
        ? (left, right) => right.rating_avg - left.rating_avg
        : (left, right) => left.name.localeCompare(right.name));
      const dishes = Object.values(menus).flatMap((menu) => menu.categories.flatMap((menuCategory) =>
        menuCategory.items.filter((item) =>
          item.isAvailable && matchingVendorIds.has(menu.vendor.id) &&
          (!q || item.name.toLowerCase().includes(q) || menuCategory.name.toLowerCase().includes(q)) &&
          (!category || menu.vendor.category === category),
        ).map((item) => ({
          id: item.id,
          name: item.name,
          image_url: item.imageUrl,
          vendor_id: menu.vendor.id,
        })),
      ));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          vendors,
          dishes,
          matchedCategories: queryCategoryKeys.map((key) => ({ key, label: categoryLabels[key] })),
          applied: {
            state: state || null,
            q: q || undefined,
            category: category || undefined,
            open: url.searchParams.get("open") === "1",
            quick: url.searchParams.get("quick") === "1",
            sort: url.searchParams.get("sort") === "rating" ? "rating" : "name",
          },
          coverage: coverageOverride ?? {
            vendorsComplete: true,
            candidateSetComplete: true,
            dishesComplete: true,
          },
        }),
      });
      return;
    }

    const menuPrefix = "/api/public/browse/vendors/";
    if (url.pathname.startsWith(menuPrefix)) {
      const slug = decodeURIComponent(url.pathname.slice(menuPrefix.length));
      counters.menus[slug] = (counters.menus[slug] ?? 0) + 1;
      counters.activeMenus += 1;
      counters.maxConcurrentMenus = Math.max(counters.maxConcurrentMenus, counters.activeMenus);
      await delay("menu");
      const failed = await maybeFail(route, "menu");
      counters.activeMenus -= 1;
      if (failed) return;
      const menu = menus[slug as keyof typeof menus];
      if (!menu) {
        await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
        return;
      }
      counters.completedMenus += 1;
      counters.completedMenusBySlug[slug] = (counters.completedMenusBySlug[slug] ?? 0) + 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(menu),
      });
      return;
    }

    await route.continue();
  });

  return {
    counters,
    setDelay(endpoint, delayMs) { delays.set(endpoint, Math.max(0, delayMs)); },
    failNext(endpoint, count = 1) { failures.set(endpoint, count); },
    setCoverage(coverage) { coverageOverride = coverage; },
  };
}

export const publicBrowseFixtureMenus = menus;
