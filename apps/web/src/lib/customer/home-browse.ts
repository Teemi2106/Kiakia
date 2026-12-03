import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@kiakia/db";
import { revalidateTag } from "next/cache";
import { headers } from "next/headers";
import { clientEnv } from "@/lib/env.client";
import { getMeasuredSupabaseFetch, measureServerTiming, logServerTiming } from "@/lib/performance/server";
import type { VendorCardVendor } from "@/app/(customer)/home/_components/VendorCard";
import { CUSTOMER_HOME_BROWSE_CACHE_TAG, CUSTOMER_VENDOR_MENU_CACHE_TAG } from "./browse-cache-tags";

const HOME_BROWSE_REVALIDATE_SECONDS = 30;

interface HomeBrowseData {
  readonly topRated: VendorCardVendor[];
  readonly allVendors: VendorCardVendor[];
  readonly dishes: Array<{ id: string; name: string; image_url: string | null; vendor_id: string }>;
}

const VENDOR_COLUMNS =
  "id, name, slug, category, avg_prep_mins, rating_avg, rating_count, banner_url, is_accepting_orders, opening_hours, state, location_lat, location_lng";

/**
 * Supabase's query builder still uses the app's normal public-key/RLS path,
 * while Next's server fetch cache stores these public GET responses across
 * requests. No cookies or user-specific data enter the shared cache.
 */
async function loadHomeBrowseData(
  state: string | null,
  requestId: string | undefined,
): Promise<HomeBrowseData> {
  const measuredFetch = getMeasuredSupabaseFetch(requestId);
  const supabase = createSupabaseClient<Database>(
    clientEnv.NEXT_PUBLIC_SUPABASE_URL,
    clientEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: (input, init) =>
          measuredFetch(input, {
            ...init,
            next: {
              revalidate: HOME_BROWSE_REVALIDATE_SECONDS,
              tags: [CUSTOMER_HOME_BROWSE_CACHE_TAG],
            },
          }),
      },
    },
  );

  let topRatedQuery = supabase
    .from("vendors")
    .select(VENDOR_COLUMNS)
    .eq("status", "active")
    .gt("rating_count", 0);
  let allVendorsQuery = supabase.from("vendors").select(VENDOR_COLUMNS).eq("status", "active");
  if (state) {
    topRatedQuery = topRatedQuery.ilike("state", state);
    allVendorsQuery = allVendorsQuery.ilike("state", state);
  }
  topRatedQuery = topRatedQuery
    .order("rating_avg", { ascending: false })
    .order("rating_count", { ascending: false })
    .limit(8);
  allVendorsQuery = allVendorsQuery.order("name", { ascending: true }).limit(30);

  const [topRatedResult, allVendorsResult, dishesResult] = await Promise.all([
    topRatedQuery,
    allVendorsQuery,
    supabase
      .from("menu_items")
      .select("id, name, image_url, vendor_id")
      .eq("is_available", true)
      .not("image_url", "is", null)
      .limit(60),
  ]);

  const error = topRatedResult.error ?? allVendorsResult.error ?? dishesResult.error;
  if (error) throw error;

  return {
    topRated: (topRatedResult.data ?? []) as unknown as VendorCardVendor[],
    allVendors: (allVendorsResult.data ?? []) as unknown as VendorCardVendor[],
    dishes: (dishesResult.data ?? []) as HomeBrowseData["dishes"],
  };
}

export async function getHomeBrowseData(state: string | null): Promise<HomeBrowseData | null> {
  const requestId = (await headers()).get("x-kiakia-request-id") ?? undefined;
  try {
    return await measureServerTiming(
      "home_browse_queries",
      () => loadHomeBrowseData(state?.trim() || null, requestId),
      { query_count: 3, ...(requestId ? { request_id: requestId } : {}) },
    );
  } catch {
    logServerTiming("home_browse_failure", 0, {
      reason: "query_error",
      ...(requestId ? { request_id: requestId } : {}),
    });
    return null;
  }
}

/** Call after a successful public vendor or menu mutation. */
export function invalidateHomeBrowseCache(): void {
  revalidateTag(CUSTOMER_HOME_BROWSE_CACHE_TAG, "max");
  revalidateTag(CUSTOMER_VENDOR_MENU_CACHE_TAG, "max");
}
