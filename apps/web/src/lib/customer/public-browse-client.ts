"use client";

import type { VendorCardVendor } from "@/app/(customer)/home/_components/VendorCard";
import type { MenuCategory, VendorSummary } from "@/app/(customer)/vendors/[slug]/_components/types";
import { useCallback, useMemo } from "react";
import { publicBrowseCache } from "./browse-query-cache";
import { usePublicBrowseQuery } from "./use-public-browse-query";
import {
  publicHomeFilterCacheKey,
  publicHomeFilterTag,
  serializeHomeBrowseFilterParams,
  type HomeBrowseFilterParams,
} from "./home-browse-filter-params";
import type { PublicHomeBrowseFilterData } from "./home-browse-filter-types";

export interface PublicHomeBrowseData {
  readonly topRated: VendorCardVendor[];
  readonly allVendors: VendorCardVendor[];
  readonly dishes: Array<{ id: string; name: string; image_url: string | null; vendor_id: string }>;
}

export interface PublicVendorMenuData {
  readonly vendor: VendorSummary;
  readonly categories: readonly MenuCategory[];
}

export const publicHomeBrowseKey = (state: string | null) =>
  `public-browse:v1:home:${encodeURIComponent(state?.trim().toLowerCase() ?? "all")}`;
export const publicVendorMenuKey = (slug: string) =>
  `public-browse:v1:vendor-menu:${encodeURIComponent(slug.trim())}`;
export const publicHomeBrowseTag = (state: string | null) => `home:${state?.trim().toLowerCase() ?? "all"}`;
export const publicVendorMenuTag = (slug: string) => `vendor-menu:${slug.trim()}`;

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (response.status === 404) throw new Error("Browse data is no longer available");
  if (!response.ok) throw new Error(`Browse request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export function fetchPublicVendorMenu(slug: string): Promise<PublicVendorMenuData> {
  return getJson(`/api/public/browse/vendors/${encodeURIComponent(slug)}`);
}

export function fetchPublicHomeBrowse(state: string | null): Promise<PublicHomeBrowseData> {
  const params = new URLSearchParams();
  if (state?.trim()) params.set("state", state.trim());
  const suffix = params.size ? `?${params}` : "";
  return getJson(`/api/public/browse/home${suffix}`);
}

export function fetchPublicHomeBrowseFilter(
  params: HomeBrowseFilterParams,
): Promise<PublicHomeBrowseFilterData> {
  const query = serializeHomeBrowseFilterParams(params);
  return getJson(`/api/public/browse/home/filter${query ? `?${query}` : ""}`);
}

export function prefetchPublicHomeFilter(params: HomeBrowseFilterParams): Promise<PublicHomeBrowseFilterData> {
  const key = publicHomeFilterCacheKey(params);
  const state = params.state?.trim() || null;
  return publicBrowseCache.query(
    key,
    () => fetchPublicHomeBrowseFilter(params),
    { tags: ["vendors", publicHomeFilterTag(state)], staleTimeMs: 20_000 },
  );
}

const MENU_PREFETCH_CONCURRENCY = 2;
const queuedMenuSlugs: Array<{ slug: string; resolve: (data: PublicVendorMenuData) => void; reject: (error: unknown) => void }> = [];
const queuedMenuRequests = new Map<string, Promise<PublicVendorMenuData>>();
let activeMenuRequests = 0;

function scheduleMenuRequest(slug: string, priority: boolean): Promise<PublicVendorMenuData> {
  const exactSlug = slug.trim();
  const key = publicVendorMenuKey(exactSlug);
  if (publicBrowseCache.hasFresh(key, 20_000)) {
    return Promise.resolve(publicBrowseCache.getCached<PublicVendorMenuData>(key)!);
  }
  const existing = queuedMenuRequests.get(key);
  if (existing) {
    if (priority) {
      const index = queuedMenuSlugs.findIndex((item) => publicVendorMenuKey(item.slug) === key);
      if (index > 0) queuedMenuSlugs.unshift(...queuedMenuSlugs.splice(index, 1));
    }
    return existing;
  }

  const request = new Promise<PublicVendorMenuData>((resolve, reject) => {
    const item = { slug: exactSlug, resolve, reject };
    if (priority) queuedMenuSlugs.unshift(item);
    else queuedMenuSlugs.push(item);
    pumpMenuRequests();
  }).finally(() => queuedMenuRequests.delete(key));
  queuedMenuRequests.set(key, request);
  return request;
}

function pumpMenuRequests(): void {
  while (activeMenuRequests < MENU_PREFETCH_CONCURRENCY && queuedMenuSlugs.length > 0) {
    const task = queuedMenuSlugs.shift();
    if (!task) return;
    activeMenuRequests += 1;
    void fetchPublicVendorMenu(task.slug)
      .then(task.resolve, task.reject)
      .finally(() => {
        activeMenuRequests -= 1;
        pumpMenuRequests();
      });
  }
}

export function prefetchPublicVendorMenu(slug: string): Promise<PublicVendorMenuData> {
  const key = publicVendorMenuKey(slug);
  return publicBrowseCache.query(
    key,
    () => scheduleMenuRequest(slug, false),
    { tags: ["vendors", publicVendorMenuTag(slug)], staleTimeMs: 20_000 },
  );
}

export function usePublicVendorMenu(slug: string) {
  const key = publicVendorMenuKey(slug);
  const exactSlug = slug.trim();
  const tags = useMemo(() => ["vendors", publicVendorMenuTag(exactSlug)], [exactSlug]);
  const queryFn = useCallback(() => scheduleMenuRequest(exactSlug, true), [exactSlug]);
  return usePublicBrowseQuery({
    key,
    queryFn,
    tags,
    staleTimeMs: 20_000,
  });
}

export function usePublicHomeBrowse(state: string | null, initialData?: PublicHomeBrowseData) {
  const normalizedState = state?.trim() || null;
  const tags = useMemo(() => ["vendors", publicHomeBrowseTag(normalizedState)], [normalizedState]);
  const queryFn = useCallback(() => fetchPublicHomeBrowse(normalizedState), [normalizedState]);
  return usePublicBrowseQuery({
    key: publicHomeBrowseKey(normalizedState),
    queryFn,
    tags,
    staleTimeMs: 30_000,
    initialData,
  });
}

export function usePublicHomeFilter(
  params: HomeBrowseFilterParams,
  options: { enabled?: boolean } = {},
) {
  const query = serializeHomeBrowseFilterParams(params);
  const normalizedState = params.state?.trim() || null;
  const tags = useMemo(
    () => ["vendors", publicHomeFilterTag(normalizedState)],
    [normalizedState],
  );
  const queryFn = useCallback(
    () => getJson<PublicHomeBrowseFilterData>(`/api/public/browse/home/filter${query ? `?${query}` : ""}`),
    [query],
  );
  return usePublicBrowseQuery({
    key: publicHomeFilterCacheKey(params),
    queryFn,
    tags,
    staleTimeMs: 20_000,
    enabled: options.enabled ?? true,
  });
}
