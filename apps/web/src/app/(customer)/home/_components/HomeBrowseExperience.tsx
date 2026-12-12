"use client";

import { MEAL_CATEGORIES, haversineDistanceM } from "@kiakia/domain";
import { EmptyState } from "@kiakia/ui";
import { useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { TrackEvent } from "../../_components/TrackEvent";
import { HorizontalScrollIndicators } from "../../_components/HorizontalScrollIndicators";
import { CategoryChips } from "./CategoryChips";
import { CravingBlocks } from "./CravingBlocks";
import { FeaturedCarousel, type FeaturedVendor } from "./FeaturedCarousel";
import { FilterChips } from "./FilterChips";
import { HomeBrowseLink } from "./HomeBrowseLink";
import { SuggestionBox } from "./SuggestionBox";
import { useCustomerStore } from "@/lib/customer/CustomerStoreProvider";
import { selectIsGuest } from "@/lib/customer/store";
import { HomeVendorPrefetcher } from "./HomeVendorPrefetcher";
import { SectionHeading } from "./SectionHeading";
import { VendorCard, type VendorCardVendor } from "./VendorCard";
import { ReactRenderProfiler } from "@/lib/performance/ReactRenderProfiler";
import { getHomeBrowseLocation, subscribeHomeBrowseLocation } from "@/lib/customer/home-browse-location-store";
import type { PublicHomeBrowseFilterData } from "@/lib/customer/home-browse-filter-types";
import {
  usePublicHomeBrowse,
  usePublicHomeFilter,
  type PublicHomeBrowseData,
} from "@/lib/customer/public-browse-client";

interface BrowseLocation {
  state: string | null;
  coords: { lat: number; lng: number } | null;
}

interface HomeBrowseExperienceProps {
  initialState: string | null;
  initialCoords: { lat: number; lng: number } | null;
  personalContent: ReactNode;
}

export function HomeBrowseExperience({ initialState, initialCoords, personalContent }: HomeBrowseExperienceProps) {
  const isGuest = useCustomerStore(selectIsGuest);
  const searchParams = useSearchParams();
  const query = searchParams.get("q")?.trim() ?? "";
  const category = searchParams.get("category") ?? "";
  const open = searchParams.get("open") === "1";
  const quick = searchParams.get("quick") === "1";
  const rating = searchParams.get("sort") === "rating";
  const hasFilters = Boolean(query || category || open || quick || rating);

  const initialLocation = useMemo<BrowseLocation>(
    () => ({ state: initialState, coords: initialCoords }),
    [initialCoords, initialState],
  );
  const getLocationSnapshot = useCallback(
    () => getHomeBrowseLocation() ?? initialLocation,
    [initialLocation],
  );
  const location = useSyncExternalStore(
    subscribeHomeBrowseLocation,
    getLocationSnapshot,
    () => initialLocation,
  );
  const [settledQuery, setSettledQuery] = useState(query);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(query), query ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [query]);

  const homeQuery = usePublicHomeBrowse(location.state);
  const filterQuery = usePublicHomeFilter({
    state: location.state,
    q: settledQuery || undefined,
    category: category || undefined,
    open: open || undefined,
    quick: quick || undefined,
    sort: rating ? "rating" : undefined,
  }, { enabled: hasFilters });

  const defaultData = homeQuery.data;
  const currentFilterData = filterQuery.data;
  const previousFilterData = useDeferredValue(currentFilterData);
  const filterData = currentFilterData ?? (filterQuery.error ? undefined : previousFilterData);
  const filterIsCurrent = Boolean(
    currentFilterData && sameAppliedFilters(currentFilterData.applied, {
      q: settledQuery || undefined,
      category: category || undefined,
      open: open || undefined,
      quick: quick || undefined,
      sort: rating ? "rating" : undefined,
    }),
  );

  const defaultVendors = useMemo(
    () => defaultData ? defaultVendorSections(defaultData, location.coords) : { topRated: [], allVendors: [], featured: [] },
    [defaultData, location.coords],
  );
  const filteredVendors = useMemo(
    () => withDistanceSorted(filterData?.vendors ?? [], location.coords, rating),
    [filterData, location.coords, rating],
  );
  const filteredDishes = useMemo(
    () => makeFeaturedItems(filterData?.dishes ?? [], filteredVendors),
    [filterData, filteredVendors],
  );
  const matchedCategories = filterData?.matchedCategories ?? [];
  const searchPending = query !== settledQuery;
  const filterPending = hasFilters && !filterQuery.error && (!filterIsCurrent || searchPending || filterQuery.isFetching);
  const categoryLabel = MEAL_CATEGORIES.find((item) => item.key === category)?.label;
  const filteredResultsTitle = query ? `Results for “${query}”` : categoryLabel ? `${categoryLabel} kitchens` : "Kitchens";

  return (
    <ReactRenderProfiler id="HomeBrowseExperience">
      <div className="mx-auto w-full max-w-7xl flex-1 px-4 pb-12 pt-5 sm:px-6 sm:pb-16 sm:pt-8">
        <HomeVendorPrefetcher />
        {personalContent}

        <div className="space-y-4 rounded-3xl border border-kk-line/40 bg-kk-card/65 p-4 shadow-[0_20px_50px_-45px_rgba(66,29,20,0.5)] sm:p-5">
          <div className="flex items-center gap-3">
            <span className="font-inter text-[11px] font-semibold uppercase tracking-[0.22em] text-kk-cocoa">Browse</span>
            <span aria-hidden="true" className="h-px flex-1 bg-kk-line/70" />
          </div>
          <ReactRenderProfiler id="HomeCategoryChips">
            <CategoryChips categories={MEAL_CATEGORIES} />
          </ReactRenderProfiler>
          <ReactRenderProfiler id="HomeFilterChips">
            <FilterChips />
          </ReactRenderProfiler>
        </div>

        <div id="vendor-results" className="mt-6 min-h-[278px] scroll-mt-40 sm:mt-10 lg:scroll-mt-24">
          <ReactRenderProfiler id="HomeResults">
            <div className="min-h-4">
              {hasFilters && filterPending && (
                <p role="status" className="font-inter text-xs text-kk-cocoa/70">
                  {query !== "" && (!filterData || !filterIsCurrent)
                    ? "Searching… showing available results as they update."
                    : !filterData || !filterIsCurrent
                      ? "Finding matching kitchens…"
                      : "Updating results…"}
                </p>
              )}
            </div>
            <div className="space-y-12">
              {hasFilters ? (
                <ReactRenderProfiler id="FilteredResults">
                  <FilteredResultHighlights
                    query={query}
                    matchedCategories={matchedCategories}
                    dishes={filteredDishes}
                    pending={filterPending}
                  />
                </ReactRenderProfiler>
              ) : (
                <ReactRenderProfiler id="DefaultResults">
                  <DefaultResultHighlights
                    data={defaultData}
                    isFetching={homeQuery.isFetching}
                    sections={defaultVendors}
                  />
                </ReactRenderProfiler>
              )}
              {(hasFilters || defaultVendors.allVendors.length > 0) && (
                <ReactRenderProfiler id="ResultsVendorSection">
                  <ResultsVendorSection
                    title={hasFilters ? filteredResultsTitle : "All vendors"}
                    hint={hasFilters
                      ? "Results refresh in the background."
                      : location.state
                        ? "Kitchens in your delivery area."
                        : "Set a delivery address to narrow these results."}
                    action={hasFilters ? (
                      <HomeBrowseLink href="/home" className="inline-flex items-center rounded-full border border-kk-line/70 bg-kk-card px-3.5 py-2 font-inter text-xs font-semibold text-kk-cocoa transition-colors hover:border-kk-red/40 hover:text-kk-red-ink">Clear filters</HomeBrowseLink>
                    ) : undefined}
                    vendors={hasFilters ? filteredVendors : defaultVendors.allVendors}
                    pending={hasFilters ? filterPending : homeQuery.isFetching}
                    hasSavedData={hasFilters ? Boolean(currentFilterData) : Boolean(defaultData)}
                    partial={hasFilters && Boolean(filterIsCurrent && currentFilterData?.coverage && (
                      !currentFilterData.coverage.candidateSetComplete ||
                      !currentFilterData.coverage.vendorsComplete ||
                      !currentFilterData.coverage.dishesComplete
                    ))}
                    error={hasFilters ? filterQuery.error : undefined}
                    query={query}
                    statusLabel={hasFilters ? "" : "Refreshing kitchens…"}
                    onRetry={() => void filterQuery.refetch().catch(() => undefined)}
                  />
                </ReactRenderProfiler>
              )}
            </div>
          </ReactRenderProfiler>
        </div>
        <SuggestionBox signedIn={!isGuest} />
        {query && settledQuery && <TrackEvent eventType="search" searchQuery={settledQuery.slice(0, 80)} />}
      </div>
    </ReactRenderProfiler>
  );
}

function DefaultResultHighlights({
  data,
  isFetching,
  sections,
}: {
  data: PublicHomeBrowseData | undefined;
  isFetching: boolean;
  sections: ReturnType<typeof defaultVendorSections>;
}) {
  if (!data) {
    if (isFetching) return <BrowseLoadingState />;
    return (
      <EmptyState
        className="border-kk-line/70 bg-kk-card/70 py-14"
        title="Kitchens are taking a while to load"
        description="Check your connection and try again. Your cart and account are still available."
        action={<button type="button" onClick={() => window.location.reload()} className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Try again</button>}
      />
    );
  }

  const hasAnyVendors = sections.topRated.length > 0 || sections.allVendors.length > 0;
  if (!hasAnyVendors) {
    return (
      <EmptyState
        className="border-kk-line/70 bg-kk-card/70 py-14"
        title="No kitchens open to you yet"
        description="Vendors are still coming on board in your area. Update your delivery address if you have moved."
        action={<HomeBrowseLink href="/profile/addresses" className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Check your address</HomeBrowseLink>}
      />
    );
  }

  return (
    <>
      {sections.featured.length > 0 && (
        <section><SectionHeading title="Featured dishes" hint="Real photos from vendors' own menus." /><FeaturedCarousel items={sections.featured} /></section>
      )}
      <CravingBlocks />
      {sections.topRated.length > 0 && (
        <section><SectionHeading title="Top rated" count={sections.topRated.length} hint="Sorted by customer rating — not a paid placement." /><VendorGrid vendors={sections.topRated} /></section>
      )}
    </>
  );
}

function FilteredResultHighlights({
  query,
  matchedCategories,
  dishes,
  pending,
}: {
  query: string;
  matchedCategories: PublicHomeBrowseFilterData["matchedCategories"];
  dishes: FeaturedVendor[];
  pending: boolean;
}) {
  const hasMatchedCategories = query !== "" && matchedCategories.length > 0;
  const hasDishes = dishes.length > 0;

  return (
    <div className={`space-y-12 ${query ? "min-h-[460px]" : "min-h-[318px]"}`}>
      {hasMatchedCategories && (
        <section>
          <SectionHeading title="Categories" count={matchedCategories.length} />
          <div id="home-matched-categories-rail" className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {matchedCategories.map((item) => (
              <HomeBrowseLink key={item.key} href={`/home?category=${encodeURIComponent(item.key)}`} className="shrink-0 rounded-full border border-kk-line/70 bg-kk-card px-4 py-2 font-inter text-sm font-semibold text-kk-cocoa transition-colors hover:border-kk-red/40 hover:text-kk-red-ink">
                {item.label}
              </HomeBrowseLink>
            ))}
          </div>
          <HorizontalScrollIndicators targetId="home-matched-categories-rail" />
        </section>
      )}
      {dishes.length > 0 && (
        <section><SectionHeading title={query ? "Food" : "Dishes"} count={dishes.length} hint="Real photos from vendors' own menus." /><FeaturedCarousel items={dishes} /></section>
      )}
      {pending && !hasMatchedCategories && !hasDishes && (
        <section aria-label="Matching dishes loading" aria-hidden="true">
          <SectionHeading title={query ? "Food" : "Dishes"} hint="Matching dishes will appear here." />
          <div className="overflow-hidden rounded-3xl border border-kk-line/60 bg-kk-card">
            <div className="aspect-16/10 animate-pulse bg-kk-line/35" />
            <div className="space-y-2.5 p-4"><div className="h-5 w-2/3 animate-pulse rounded-lg bg-kk-line/35" /><div className="h-4 w-1/3 animate-pulse rounded-lg bg-kk-line/35" /></div>
          </div>
        </section>
      )}
      {!pending && !hasDishes && (
        <p className="font-inter text-sm text-ink-muted">
          {hasMatchedCategories
            ? "No featured dishes match these filters."
            : query
              ? "No matching categories or dishes were found."
              : "No dish previews match these filters."}
        </p>
      )}
    </div>
  );
}

function ResultsVendorSection({
  title,
  hint,
  action,
  vendors,
  pending,
  hasSavedData,
  partial,
  error,
  query,
  statusLabel,
  onRetry,
}: {
  title: string;
  hint: string;
  action?: ReactNode;
  vendors: VendorCardVendor[];
  pending: boolean;
  hasSavedData: boolean;
  partial: boolean;
  error?: Error;
  query: string;
  statusLabel: string;
  onRetry: () => void;
}) {
  return (
    <section aria-busy={pending} className={`min-h-[278px]${pending ? " opacity-60 transition-opacity" : ""}`}>
      {pending && statusLabel && <p role="status" className="mb-3 font-inter text-xs text-kk-cocoa/70">{statusLabel}</p>}
      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-kk-line/70 bg-kk-card px-4 py-3 font-inter text-sm text-kk-cocoa">
          <span>{hasSavedData ? "Showing saved matches; the latest refresh failed." : "Search could not load. Check your connection and try again."}</span>
          <button type="button" onClick={onRetry} className="font-semibold text-kk-red-ink hover:underline">Retry search</button>
        </div>
      )}
      {partial && (
        <p role="status" className="mb-4 rounded-2xl border border-kk-orange/35 bg-kk-orange/10 px-4 py-3 font-inter text-sm text-kk-cocoa">
          This is a partial set of matches. Some kitchens or dishes may be missing; narrow the search or retry.
        </p>
      )}
      <SectionHeading title={title} count={vendors.length} hint={hint} action={action} />
      {vendors.length === 0 ? (
        pending ? <BrowseLoadingState compact /> : error ? (
          <EmptyState
            className="border-kk-line/70 bg-kk-card/70 py-14"
            title="Search could not load"
            description="Check your connection and retry."
            action={<button type="button" onClick={onRetry} className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Retry search</button>}
          />
        ) : partial ? (
          <EmptyState
            className="border-kk-line/70 bg-kk-card/70 py-14"
            title="We couldn't check every kitchen"
            description="The available data was incomplete, so we can't confirm that there are no matches. Try again or narrow your search."
            action={<button type="button" onClick={onRetry} className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Retry search</button>}
          />
        ) : (
          <EmptyState
            className="border-kk-line/70 bg-kk-card/70 py-14"
            title="Nothing matched that"
            description={`No vendors match your filters${query ? ` for “${query}”` : ""}. Try a different search, or drop a filter or two.`}
            action={<HomeBrowseLink href="/home" className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Clear filters</HomeBrowseLink>}
          />
        )
      ) : <VendorGrid vendors={vendors} />}
    </section>
  );
}
function BrowseLoadingState({ compact = false }: { compact?: boolean }) {
  return (
    <section aria-label="Kitchens loading" className={compact ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}>
      {!compact && <p role="status" className="sr-only">Loading kitchens</p>}
      {Array.from({ length: compact ? 2 : 4 }, (_, index) => (
        <div key={index} className="overflow-hidden rounded-3xl border border-kk-line/60 bg-kk-card">
          <div className="aspect-16/10 animate-pulse bg-kk-line/35" />
          <div className="space-y-2.5 p-4"><div className="h-5 w-2/3 animate-pulse rounded-lg bg-kk-line/35" /><div className="h-4 w-1/3 animate-pulse rounded-lg bg-kk-line/35" /><div className="h-6 w-1/2 animate-pulse rounded-lg bg-kk-line/35" /></div>
        </div>
      ))}
    </section>
  );
}

function VendorGrid({ vendors }: { vendors: VendorCardVendor[] }) {
  return (
    <ReactRenderProfiler id="VendorGrid">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {vendors.map((vendor) => (
          <ReactRenderProfiler key={vendor.id} id="VendorCard">
            <VendorCard vendor={vendor} />
          </ReactRenderProfiler>
        ))}
      </div>
    </ReactRenderProfiler>
  );
}

function defaultVendorSections(data: PublicHomeBrowseData, coords: BrowseLocation["coords"]) {
  const topRated = withDistanceSorted(data.topRated, coords, true);
  const topRatedIds = new Set(topRated.map((vendor) => vendor.id));
  const allVendors = withDistanceSorted(data.allVendors.filter((vendor) => !topRatedIds.has(vendor.id)), coords, false);
  const vendorById = new Map([...topRated, ...allVendors].map((vendor) => [vendor.id, vendor]));
  const featured: FeaturedVendor[] = [];
  const featuredIds = new Set<string>();
  for (const dish of data.dishes) {
    const vendor = vendorById.get(dish.vendor_id);
    if (!vendor || !dish.image_url || featuredIds.has(vendor.id)) continue;
    featuredIds.add(vendor.id);
    featured.push({ vendor, dishName: dish.name, dishImageUrl: dish.image_url });
    if (featured.length === 10) break;
  }
  return { topRated, allVendors, featured };
}

function withDistanceSorted<T extends VendorCardVendor>(vendors: T[], coords: BrowseLocation["coords"], keepOrder: boolean): T[] {
  if (!coords) return vendors;
  const withDistance = vendors.map((vendor) => ({
    ...vendor,
    distanceM: vendor.location_lat != null && vendor.location_lng != null
      ? haversineDistanceM(coords, { lat: vendor.location_lat, lng: vendor.location_lng })
      : null,
  }));
  if (keepOrder) return withDistance;
  return withDistance.sort((a, b) => {
    if (a.distanceM == null && b.distanceM == null) return 0;
    if (a.distanceM == null) return 1;
    if (b.distanceM == null) return -1;
    return a.distanceM - b.distanceM;
  });
}

function makeFeaturedItems(
  dishes: PublicHomeBrowseFilterData["dishes"],
  vendors: VendorCardVendor[],
): FeaturedVendor[] {
  const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  const items: FeaturedVendor[] = [];
  for (const dish of dishes) {
    const vendor = vendorById.get(dish.vendor_id);
    if (!vendor || !dish.image_url) continue;
    items.push({ vendor, dishName: dish.name, dishImageUrl: dish.image_url });
    if (items.length === 24) break;
  }
  return items;
}

function sameAppliedFilters(
  applied: PublicHomeBrowseFilterData["applied"],
  requested: { q?: string; category?: string; open?: boolean; quick?: boolean; sort?: "rating" },
) {
  return (applied.q ?? "") === (requested.q ?? "") &&
    (applied.category ?? "") === (requested.category ?? "") &&
    Boolean(applied.open) === Boolean(requested.open) &&
    Boolean(applied.quick) === Boolean(requested.quick) &&
    (applied.sort ?? "name") === (requested.sort ?? "name");
}
