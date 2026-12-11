import "server-only";

import { customerPriceKobo, koboOf, mealCategoryLabel } from "@kiakia/domain";
import type { Database } from "@kiakia/db";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { headers } from "next/headers";
import { clientEnv } from "@/lib/env.client";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMeasuredSupabaseFetch, measureServerTiming } from "@/lib/performance/server";
import { CUSTOMER_VENDOR_MENU_CACHE_TAG } from "./browse-cache-tags";
import type {
  MenuCategory,
  MenuItem,
  VendorDayHours,
  VendorSummary,
} from "@/app/(customer)/vendors/[slug]/_components/types";

const REVALIDATE_SECONDS = 20;
const OPERATING_HOURS_DAY_COUNT = 7;

type VendorRow = {
  id: string;
  name: string;
  slug: string;
  category: string;
  description: string | null;
  banner_url: string | null;
  logo_url: string | null;
  rating_avg: number;
  rating_count: number;
  avg_prep_mins: number;
  is_accepting_orders: boolean;
  min_order_kobo: number;
  delivery_radius_m: number;
  opening_hours: unknown;
  status: string;
};

type CategoryRow = {
  id: string;
  category_key: string;
  sort_order: number;
  is_active: boolean;
};

type ItemRow = {
  id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  image_url: string | null;
  price_kobo: number;
  is_available: boolean;
  sort_order: number;
};

type GroupRow = {
  id: string;
  menu_item_id: string;
  name: string;
  min_select: number;
  max_select: number;
  is_required: boolean;
};

type OptionRow = {
  id: string;
  group_id: string;
  name: string;
  price_delta_kobo: number;
  is_available: boolean;
};

function parseOperatingHours(raw: unknown): VendorDayHours[] | null {
  if (!Array.isArray(raw) || raw.length !== OPERATING_HOURS_DAY_COUNT) return null;
  return raw as VendorDayHours[];
}

async function createPublicBrowseClient() {
  const requestId = (await headers()).get("x-kiakia-request-id") ?? undefined;
  const measuredFetch = getMeasuredSupabaseFetch(requestId);
  const cachedFetch: typeof fetch = (input, init) =>
    measuredFetch(input, {
      ...init,
      next: {
        revalidate: REVALIDATE_SECONDS,
        tags: [CUSTOMER_VENDOR_MENU_CACHE_TAG],
      },
    });

  return createSupabaseClient<Database>(
    clientEnv.NEXT_PUBLIC_SUPABASE_URL,
    clientEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: cachedFetch },
    },
  );
}

/** Public RLS read only. The short server data-cache lifetime is for browsing;
 * checkout still verifies the current price and availability authoritatively. */
export const getPublicVendorBySlug = cache(async (slug: string) => {
  const supabase = await createPublicBrowseClient();
  return supabase
    .from("vendors")
    .select(
      "id, name, slug, category, description, banner_url, logo_url, rating_avg, rating_count, avg_prep_mins, is_accepting_orders, min_order_kobo, delivery_radius_m, opening_hours, status",
    )
    .eq("slug", slug)
    .maybeSingle();
});

async function loadPublicVendorMenu(slug: string) {
  const { data: vendorRow, error: vendorError } = await getPublicVendorBySlug(slug);
  if (vendorError || !vendorRow || vendorRow.status !== "active") return null;

  const supabase = await createPublicBrowseClient();
  const [{ data: categoryData }, { data: itemData }, groupsResult, optionsResult, pricingResult] =
    await Promise.all([
      supabase
        .from("menu_categories")
        .select("id, category_key, sort_order, is_active")
        .eq("vendor_id", vendorRow.id)
        .eq("is_active", true)
        .order("sort_order"),
      supabase
        .from("menu_items")
        .select("id, category_id, name, description, image_url, price_kobo, is_available, sort_order")
        .eq("vendor_id", vendorRow.id)
        .order("sort_order"),
      supabase
        .from("option_groups")
        .select("id, menu_item_id, name, min_select, max_select, is_required, menu_items!inner(vendor_id)")
        .eq("menu_items.vendor_id", vendorRow.id),
      supabase
        .from("options")
        .select("id, group_id, name, price_delta_kobo, is_available, option_groups!inner(menu_items!inner(vendor_id))")
        .eq("option_groups.menu_items.vendor_id", vendorRow.id),
      createAdminClient()
        .from("vendors")
        .select("commission_bps")
        .eq("id", vendorRow.id)
        .single(),
    ]);

  if (pricingResult.error || !pricingResult.data) {
    throw new Error("Vendor pricing is unavailable.");
  }
  const commissionBps = pricingResult.data.commission_bps;

  const categoryRows = (categoryData ?? []) as unknown as CategoryRow[];
  const itemRows = (itemData ?? []) as unknown as ItemRow[];
  const groupRows = (groupsResult.data ?? []) as unknown as GroupRow[];
  const optionRows = (optionsResult.data ?? []) as unknown as OptionRow[];

  // Build the menu in linear passes. The previous nested filter chain rescanned
  // every option group and option for every item in larger menus.
  const optionsByGroup = new Map<string, OptionRow[]>();
  for (const option of optionRows) {
    const rows = optionsByGroup.get(option.group_id) ?? [];
    rows.push(option);
    optionsByGroup.set(option.group_id, rows);
  }

  const groupsByItem = new Map<string, MenuItem["optionGroups"][number][]>();
  for (const group of groupRows) {
    const rows = groupsByItem.get(group.menu_item_id) ?? [];
    rows.push({
      id: group.id,
      name: group.name,
      minSelect: group.min_select,
      maxSelect: group.max_select,
      isRequired: group.is_required,
      options: (optionsByGroup.get(group.id) ?? []).map((option) => ({
        id: option.id,
        name: option.name,
        priceDeltaKobo: customerPriceKobo(koboOf(option.price_delta_kobo), commissionBps),
        isAvailable: option.is_available,
      })),
    });
    groupsByItem.set(group.menu_item_id, rows);
  }

  const toMenuItem = (item: ItemRow): MenuItem => ({
    id: item.id,
    name: item.name,
    description: item.description,
    imageUrl: item.image_url,
    priceKobo: customerPriceKobo(koboOf(item.price_kobo), commissionBps),
    isAvailable: item.is_available,
    optionGroups: groupsByItem.get(item.id) ?? [],
  });

  const itemsByCategory = new Map<string, MenuItem[]>();
  const uncategorized: MenuItem[] = [];
  const categoryIds = new Set(categoryRows.map((category) => category.id));
  for (const item of itemRows) {
    const menuItem = toMenuItem(item);
    if (!item.category_id || !categoryIds.has(item.category_id)) {
      uncategorized.push(menuItem);
      continue;
    }
    const rows = itemsByCategory.get(item.category_id) ?? [];
    rows.push(menuItem);
    itemsByCategory.set(item.category_id, rows);
  }

  const categories: MenuCategory[] = categoryRows.map((category) => ({
    id: category.id,
    name: mealCategoryLabel(category.category_key),
    items: itemsByCategory.get(category.id) ?? [],
  }));
  if (uncategorized.length > 0) {
    categories.push({ id: "uncategorized", name: "Other", items: uncategorized });
  }

  const vendor = vendorRow as unknown as VendorRow;
  const vendorSummary: VendorSummary = {
    id: vendor.id,
    name: vendor.name,
    slug: vendor.slug,
    category: vendor.category,
    description: vendor.description,
    bannerUrl: vendor.banner_url,
    logoUrl: vendor.logo_url,
    ratingAvg: vendor.rating_avg,
    ratingCount: vendor.rating_count,
    avgPrepMins: vendor.avg_prep_mins,
    isAcceptingOrders: vendor.is_accepting_orders,
    minOrderKobo: vendor.min_order_kobo,
    deliveryRadiusM: vendor.delivery_radius_m,
    operatingHours: parseOperatingHours(vendor.opening_hours),
  };

  return { vendor: vendorSummary, categories };
}

export async function getPublicVendorMenu(slug: string) {
  const requestId = (await headers()).get("x-kiakia-request-id") ?? undefined;
  return measureServerTiming("vendor_menu_load", () => loadPublicVendorMenu(slug), {
    query_count: 6,
    ...(requestId ? { request_id: requestId } : {}),
  });
}
