import "server-only";

import { MEAL_CATEGORIES } from "@kiakia/domain";
import type { Database } from "@kiakia/db";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { clientEnv } from "@/lib/env.client";
import { isVendorOpenNow } from "@/app/(customer)/home/_lib/opening-hours";
import { getMeasuredSupabaseFetch, measureServerTiming } from "@/lib/performance/server";
import { CUSTOMER_HOME_BROWSE_CACHE_TAG } from "./browse-cache-tags";
import type { HomeBrowseFilterParams } from "./home-browse-filter-params";
import { getHomeBrowseCoverage, type PublicHomeBrowseFilterData } from "./home-browse-filter-types";

const REVALIDATE_SECONDS = 20;
const PAGE_SIZE = 500;
const MAX_SOURCE_ROWS = 5_000;
const MAX_VENDOR_RESULTS = 250;
const MAX_DISH_RESULTS = 120;
const VENDOR_ID_BATCH_SIZE = 200;

const VENDOR_COLUMNS =
  "id, name, slug, category, avg_prep_mins, rating_avg, rating_count, banner_url, is_accepting_orders, opening_hours, state, location_lat, location_lng";

interface VendorBrowseRow {
  id: string;
  name: string;
  slug: string;
  category: string;
  avg_prep_mins: number;
  rating_avg: number;
  rating_count: number;
  banner_url: string | null;
  is_accepting_orders: boolean;
  opening_hours: unknown;
  state: string | null;
  location_lat: number | null;
  location_lng: number | null;
}

interface CategoryBrowseRow {
  id: string;
  category_key: string;
}

interface DishBrowseRow {
  id: string;
  name: string;
  image_url: string | null;
  vendor_id: string;
}

interface PagedRows<T> {
  rows: T[];
  complete: boolean;
}

async function readAllPages<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown | null }>,
): Promise<PagedRows<T>> {
  const rows: T[] = [];
  for (let from = 0; from <= MAX_SOURCE_ROWS; from += PAGE_SIZE) {
    const { data, error } = await loadPage(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    if (from === MAX_SOURCE_ROWS) return { rows, complete: page.length === 0 };
    rows.push(...page);
    if (page.length < PAGE_SIZE) return { rows, complete: true };
  }
  return { rows, complete: false };
}

async function mapWithConcurrency<Input, Output>(
  inputs: readonly Input[],
  concurrency: number,
  operation: (input: Input) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(inputs.length);
  let nextIndex = 0;
  const workers = Math.min(concurrency, inputs.length);
  await Promise.all(Array.from({ length: workers }, async () => {
    while (nextIndex < inputs.length) {
      const index = nextIndex++;
      results[index] = await operation(inputs[index]);
    }
  }));
  return results;
}

async function createPublicBrowseClient() {
  const requestId = (await headers()).get("x-kiakia-request-id") ?? undefined;
  const measuredFetch = getMeasuredSupabaseFetch(requestId);
  return createSupabaseClient<Database>(
    clientEnv.NEXT_PUBLIC_SUPABASE_URL,
    clientEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: (input, init) =>
          measuredFetch(input, {
            ...init,
            next: { revalidate: REVALIDATE_SECONDS, tags: [CUSTOMER_HOME_BROWSE_CACHE_TAG] },
          }),
      },
    },
  );
}

function escapeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_*]/g, "\\$&");
}

async function readCategories(
  supabase: Awaited<ReturnType<typeof createPublicBrowseClient>>,
  keys: readonly string[],
): Promise<PagedRows<CategoryBrowseRow>> {
  if (keys.length === 0) return { rows: [], complete: true };
  return readAllPages<CategoryBrowseRow>((from, to) =>
    supabase
      .from("menu_categories")
      .select("id, category_key")
      .eq("is_active", true)
      .in("category_key", [...keys])
      .order("id")
      .range(from, to),
  );
}

async function readCategoryDishes(
  supabase: Awaited<ReturnType<typeof createPublicBrowseClient>>,
  categoryIds: readonly string[],
): Promise<PagedRows<DishBrowseRow>> {
  const categoryIdBatches = Array.from({ length: Math.ceil(categoryIds.length / 100) }, (_, index) =>
    categoryIds.slice(index * 100, (index + 1) * 100),
  );
  const batchResults = await mapWithConcurrency(categoryIdBatches, 4, (ids) =>
    readAllPages<DishBrowseRow>((from, to) =>
      supabase
        .from("menu_items")
        .select("id, name, image_url, vendor_id")
        .in("category_id", ids)
        .eq("is_available", true)
        .order("id")
        .range(from, to),
    ),
  );
  return {
    rows: batchResults.flatMap((result) => result.rows),
    complete: batchResults.every((result) => result.complete),
  };
}

async function readVendorNameMatches(
  supabase: Awaited<ReturnType<typeof createPublicBrowseClient>>,
  q: string,
  state: string | null,
): Promise<PagedRows<{ id: string }>> {
  const pattern = `%${escapeIlikeLiteral(q)}%`;
  return readAllPages<{ id: string }>((from, to) => {
    let query = supabase
      .from("vendors")
      .select("id")
      .eq("status", "active")
      .ilike("name", pattern);
    if (state) query = query.ilike("state", escapeIlikeLiteral(state));
    return query.order("id").range(from, to);
  });
}

async function readDishNameMatches(
  supabase: Awaited<ReturnType<typeof createPublicBrowseClient>>,
  q: string,
): Promise<PagedRows<DishBrowseRow>> {
  const pattern = `%${escapeIlikeLiteral(q)}%`;
  return readAllPages<DishBrowseRow>((from, to) =>
    supabase
      .from("menu_items")
      .select("id, name, image_url, vendor_id")
      .eq("is_available", true)
      .ilike("name", pattern)
      .order("id")
      .range(from, to),
  );
}

async function readVendorRows(
  supabase: Awaited<ReturnType<typeof createPublicBrowseClient>>,
  params: HomeBrowseFilterParams,
  candidateIds: readonly string[] | null,
): Promise<PagedRows<VendorBrowseRow>> {
  if (candidateIds && candidateIds.length === 0) return { rows: [], complete: true };
  const idBatches = candidateIds
    ? Array.from({ length: Math.ceil(candidateIds.length / VENDOR_ID_BATCH_SIZE) }, (_, index) =>
        candidateIds.slice(index * VENDOR_ID_BATCH_SIZE, (index + 1) * VENDOR_ID_BATCH_SIZE),
      )
    : [null];
  const batchResults = await mapWithConcurrency(idBatches, 4, (ids) =>
    readAllPages<VendorBrowseRow>((from, to) => {
      let query = supabase.from("vendors").select(VENDOR_COLUMNS).eq("status", "active");
      if (params.state) query = query.ilike("state", escapeIlikeLiteral(params.state));
      if (ids) query = query.in("id", [...ids]);
      if (params.quick) query = query.lte("avg_prep_mins", 30);
      query = params.sort === "rating"
        ? query.order("rating_avg", { ascending: false }).order("rating_count", { ascending: false }).order("id")
        : query.order("name", { ascending: true }).order("id");
      return query.range(from, to);
    }),
  );
  return {
    rows: batchResults.flatMap((result) => result.rows),
    complete: batchResults.every((result) => result.complete),
  };
}

function uniqueById<T extends { id: string }>(rows: readonly T[]): T[] {
  return Array.from(new Map(rows.map((row) => [row.id, row])).values());
}

/** Public-only, fully paged search/filter result. No session, account, cart,
 * address coordinates, or order data is read or returned. `coverage` tells
 * consumers when local narrowing is safe. */
async function loadFilteredHomeBrowse(params: HomeBrowseFilterParams): Promise<PublicHomeBrowseFilterData> {
  const supabase = await createPublicBrowseClient();
  const matchingCategories = params.q
    ? MEAL_CATEGORIES.filter((category) => category.label.toLowerCase().includes(params.q!.toLowerCase()))
    : [];
  const categoryKeys = [...new Set([
    ...(params.category ? [params.category] : []),
    ...matchingCategories.map((category) => category.key),
  ])];

  const [categoryResult, vendorNameResult, dishNameResult] = await Promise.all([
    readCategories(supabase, categoryKeys),
    params.q ? readVendorNameMatches(supabase, params.q, params.state) : Promise.resolve({ rows: [], complete: true }),
    params.q ? readDishNameMatches(supabase, params.q) : Promise.resolve({ rows: [], complete: true }),
  ]);

  const selectedCategoryIds = categoryResult.rows
    .filter((category) => category.category_key === params.category)
    .map((category) => category.id);
  const labelCategoryKeys = new Set(matchingCategories.map((category) => category.key));
  const searchCategoryIds = categoryResult.rows
    .filter((category) => labelCategoryKeys.has(category.category_key))
    .map((category) => category.id);
  const [selectedCategoryDishes, searchCategoryDishes] = await Promise.all([
    readCategoryDishes(supabase, selectedCategoryIds),
    readCategoryDishes(supabase, searchCategoryIds),
  ]);

  const searchDishRows = uniqueById([...dishNameResult.rows, ...searchCategoryDishes.rows]);
  const categoryVendorIds = new Set(selectedCategoryDishes.rows.map((dish) => dish.vendor_id));
  const searchVendorIds = new Set([
    ...vendorNameResult.rows.map((vendor) => vendor.id),
    ...searchDishRows.map((dish) => dish.vendor_id),
  ]);
  let candidateIds: string[] | null = null;
  if (params.q && params.category) {
    candidateIds = [...searchVendorIds].filter((id) => categoryVendorIds.has(id));
  } else if (params.q) {
    candidateIds = [...searchVendorIds];
  } else if (params.category) {
    candidateIds = [...categoryVendorIds];
  }

  const candidateSourcesComplete =
    categoryResult.complete &&
    vendorNameResult.complete &&
    dishNameResult.complete &&
    selectedCategoryDishes.complete &&
    searchCategoryDishes.complete;
  const vendorResult = await readVendorRows(supabase, params, candidateIds);
  let matchingVendors = vendorResult.rows;
  if (params.open) matchingVendors = matchingVendors.filter(isVendorOpenNow);
  matchingVendors.sort((left, right) => params.sort === "rating"
    ? right.rating_avg - left.rating_avg || right.rating_count - left.rating_count || left.id.localeCompare(right.id)
    : left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  const vendorsTruncated = matchingVendors.length > MAX_VENDOR_RESULTS;
  const vendors = matchingVendors.slice(0, MAX_VENDOR_RESULTS);

  const candidateVendorIds = new Set(vendors.map((vendor) => vendor.id));
  const dishRows = uniqueById([
    ...(params.category ? selectedCategoryDishes.rows : []),
    ...(params.q ? searchDishRows : []),
  ]).filter((dish) => candidateVendorIds.has(dish.vendor_id));
  const dishesTruncated = dishRows.length > MAX_DISH_RESULTS;

  const coverage = getHomeBrowseCoverage({
    candidateSourcesComplete,
    vendorReadComplete: vendorResult.complete,
    vendorResultsTruncated: vendorsTruncated,
    dishSourcesComplete: candidateSourcesComplete,
    dishResultsTruncated: dishesTruncated,
  });

  return {
    vendors,
    dishes: dishRows.slice(0, MAX_DISH_RESULTS),
    matchedCategories: matchingCategories,
    applied: params,
    coverage,
  };
}

export async function getPublicHomeBrowseFilter(
  params: HomeBrowseFilterParams,
): Promise<PublicHomeBrowseFilterData> {
  return measureServerTiming(
    "home_browse_filter_queries",
    () => loadFilteredHomeBrowse(params),
  );
}
