// app/(customer)/home/_components/CategoryChips.tsx
"use client";

import { cn } from "@kiakia/ui";
import type { MealCategoryPreset } from "@kiakia/domain";
import { useSearchParams } from "next/navigation";
import {
  Bean,
  Cookie,
  CupSoda,
  Drumstick,
  Egg,
  Flame,
  LayoutGrid,
  Package,
  Salad,
  Sandwich,
  Soup,
  Star,
  Utensils,
  Wheat,
  type LucideIcon,
} from "lucide-react";
import { AutoSwipeRail } from "./AutoSwipeRail";
import { HomeBrowseLink } from "./HomeBrowseLink";

// Keyed by the same preset keys menu items are categorized under
// (packages/domain/src/meal-categories.ts's MEAL_CATEGORIES) — falls back to
// a generic fork/knife for anything not covered here.
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  swallow: Wheat,
  soups: Soup,
  rice_dishes: Utensils,
  beans_dishes: Bean,
  pasta_noodles: Utensils,
  swallow_soup_combos: Package,
  proteins_meat: Drumstick,
  snacks_small_chops: Cookie,
  breakfast: Egg,
  grills_bbq: Flame,
  fast_food: Sandwich,
  sides: Salad,
  drinks: CupSoda,
  local_specials: Star,
};

interface CategoryChipsProps {
  categories: readonly MealCategoryPreset[];
}

function hrefFor(categoryKey: string | null, currentParams: URLSearchParams) {
  const params = new URLSearchParams(currentParams.toString());
  params.delete("category");
  if (categoryKey) params.set("category", categoryKey);
  const qs = params.toString();
  return qs ? `/home?${qs}` : "/home";
}

/**
 * One scroll rail at every breakpoint. This used to render two entirely
 * separate lists — icon tiles on mobile, text pills on desktop — which meant
 * the same control looked like two different features depending on the
 * window, and every change had to be made twice.
 */
export function CategoryChips({ categories }: CategoryChipsProps) {
  const searchParams = useSearchParams();
  const selectedCategory = searchParams.get("category") ?? undefined;
  const items = [
    { key: null as string | null, label: "All" },
    ...categories.map((c) => ({ key: c.key as string | null, label: c.label })),
  ];

  return (
    <div>
      <div className="relative">
        <AutoSwipeRail id="home-categories-rail" className="flex gap-2.5 overflow-x-auto pb-2 pr-10 [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => {
            const isActive = item.key === (selectedCategory ?? null);
            const Icon = item.key ? (CATEGORY_ICONS[item.key] ?? Utensils) : LayoutGrid;
            return (
              <HomeBrowseLink
                key={item.label}
                href={hrefFor(item.key, new URLSearchParams(searchParams.toString()))}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex h-11 shrink-0 items-center gap-2 rounded-full border pl-2.5 pr-4 font-inter text-sm font-semibold transition-all duration-200 active:duration-75",
                  isActive
                    ? "border-transparent bg-kk-red text-white shadow-[0_10px_22px_-12px_rgba(182,25,19,0.95)]"
                    : "border-kk-line/70 bg-kk-card text-kk-cocoa hover:-translate-y-0.5 hover:border-kk-red/40 hover:text-kk-ink",
                )}
              >
                <span
                  className={cn(
                    "flex size-7 items-center justify-center rounded-full transition-colors",
                    isActive ? "bg-kk-card/20 text-white" : "bg-kk-sand text-kk-red-ink",
                  )}
                >
                  <Icon className="size-4" />
                </span>
                {item.label}
              </HomeBrowseLink>
            );
          })}
        </AutoSwipeRail>

        {/* Fades the rail out at the right edge so it reads as scrollable. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-kk-cream to-transparent"
        />
      </div>
    </div>
  );
}
