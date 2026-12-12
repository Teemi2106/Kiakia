// app/(customer)/vendors/[slug]/_components/VendorMenu.tsx
"use client";

import { useState, useMemo, useEffect } from "react";
import dynamic from "next/dynamic";
import { SearchX } from "lucide-react";
import { useCustomerStore } from "@/lib/customer/CustomerStoreProvider";
import { plainLineFor } from "@/lib/customer/store";
import { VendorSidebar } from "./VendorSidebar";
import { CategoryNav } from "./CategoryNav";
import { MenuSearchBar } from "./MenuSearchBar";
import { MenuSection } from "./MenuSection";
import type { MenuCategory, MenuItem, VendorSummary } from "./types";
import { ReactRenderProfiler } from "@/lib/performance/ReactRenderProfiler";

const ItemOptionsSheet = dynamic(
  () => import("./ItemOptionsSheet").then((module) => module.ItemOptionsSheet),
  { ssr: false, loading: () => null },
);

export function VendorMenu({
  vendor,
  categories,
  initialSearchQuery,
}: {
  vendor: VendorSummary;
  categories: readonly MenuCategory[];
  initialSearchQuery: string;
}) {
  const [activeItem, setActiveItem] = useState<MenuItem | null>(null);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [activeCategoryId, setActiveCategoryId] = useState("all");
  const lines = useCustomerStore((s) => s.lines);
  const cartVendorId = useCustomerStore((s) => s.cart?.vendorId);
  const addToCart = useCustomerStore((s) => s.addToCart);
  const setQty = useCustomerStore((s) => s.setQty);
  const notify = useCustomerStore((s) => s.notify);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- Keep the controlled search input aligned when Next reuses this menu for a changed URL query.
  useEffect(() => setSearchQuery(initialSearchQuery), [initialSearchQuery]);

  const visibleCategories = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return categories
      .map((category) => ({
        ...category,
        items: category.items.filter((item) => {
          if (!query) return true;
          return (
            category.name.toLowerCase().includes(query) ||
            item.name.toLowerCase().includes(query) ||
            (item.description ?? "").toLowerCase().includes(query)
          );
        }),
      }))
      .filter((category) => category.items.length > 0)
      .filter(
        (category) =>
          activeCategoryId === "all" || category.id === activeCategoryId,
      );
  }, [categories, searchQuery, activeCategoryId]);

  const hasAnyItems = categories.some((category) => category.items.length > 0);

  // The stepper tracks only this vendor's no-option lines (see plainLineFor).
  const qtyByItemId = useMemo(() => {
    const qty: Record<string, number> = {};
    if (cartVendorId !== vendor.id) return qty;
    for (const category of categories) {
      for (const item of category.items) {
        const line = plainLineFor(lines, item.id);
        if (line) qty[item.id] = line.qty;
      }
    }
    return qty;
  }, [lines, cartVendorId, vendor.id, categories]);

  // Both paths are optimistic: the cart and the stepper move on tap and the
  // write follows. A failure undoes the change and posts an error notice.
  async function handleAdd(
    item: MenuItem,
    selectedOptionIds: readonly string[],
    qty: number,
  ) {
    const chosenOptions = item.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => selectedOptionIds.includes(o.id));

    const added = await addToCart({
      vendorId: vendor.id,
      vendorName: vendor.name,
      menuItemId: item.id,
      name: item.name,
      imageUrl: item.imageUrl,
      unitPriceKobo:
        item.priceKobo +
        chosenOptions.reduce((sum, o) => sum + o.priceDeltaKobo, 0),
      qty,
      options: chosenOptions.map((o) => ({
        optionId: o.id,
        name: o.name,
        priceDeltaKobo: o.priceDeltaKobo,
      })),
    });
    if (added) notify(`Added ${item.name} to your cart.`, "success");
  }

  const handleAddClick = (item: MenuItem) => {
    if (item.optionGroups.length > 0) {
      // Items with option groups always reopen the sheet — a second tap
      // could pick different options, so there's no single "the" existing
      // line to increment (see plainLineFor).
      setActiveItem(item);
      return;
    }

    const existing = cartVendorId === vendor.id ? plainLineFor(lines, item.id) : undefined;
    if (existing) void setQty(existing.id, existing.qty + 1);
    else void handleAdd(item, [], 1);
  };

  const handleDecrementClick = (item: MenuItem) => {
    const existing = plainLineFor(lines, item.id);
    if (existing) void setQty(existing.id, existing.qty - 1);
  };

  const nonEmptyCategories = categories.filter(
    (category) => category.items.length > 0,
  );

  return (
    <ReactRenderProfiler id="VendorMenu">
      <div className="flex flex-1 flex-col pb-24">
      <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Sidebar */}
          <aside className="w-full shrink-0 lg:sticky lg:top-24 lg:w-[320px]">
            <ReactRenderProfiler id="VendorSidebar">
              <VendorSidebar vendor={vendor} />
            </ReactRenderProfiler>
          </aside>

          {/* Menu column */}
          <div className="min-w-0 flex-1">
            {hasAnyItems && (
              <>
                <div className="mb-4">
                  <ReactRenderProfiler id="MenuSearchBar">
                    <MenuSearchBar
                      value={searchQuery}
                      onChange={setSearchQuery}
                      vendorName={vendor.name}
                    />
                  </ReactRenderProfiler>
                </div>
                <p className="mb-3 font-inter text-xs text-kk-cocoa/75">
                  Menu details refresh periodically. Prices and availability are checked again at checkout.
                </p>
                <ReactRenderProfiler id="MenuCategoryNav">
                  <CategoryNav
                    categories={nonEmptyCategories}
                    activeId={activeCategoryId}
                    onSelect={setActiveCategoryId}
                  />
                </ReactRenderProfiler>
              </>
            )}

            <div className="py-6">
              {!hasAnyItems ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-kk-line bg-kk-card p-10 text-center">
                  <p className="font-inter text-sm font-medium text-kk-ink">
                    This vendor hasn&apos;t added a menu yet.
                  </p>
                  <p className="max-w-sm font-inter text-sm text-kk-cocoa">
                    Check back soon — new items usually show up here shortly
                    after a store opens.
                  </p>
                </div>
              ) : visibleCategories.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-kk-line bg-kk-card p-10 text-center">
                  <SearchX className="size-6 text-kk-cocoa/50" />
                  <p className="font-inter text-sm font-medium text-kk-ink">
                    No items match &quot;{searchQuery}&quot;.
                  </p>
                  <p className="max-w-sm font-inter text-sm text-kk-cocoa">
                    Try a different search term or browse another category.
                  </p>
                </div>
              ) : (
                <div className="space-y-10">
                  {visibleCategories.map((category) => (
                    <ReactRenderProfiler key={category.id} id="MenuSection">
                      <MenuSection
                        category={category}
                        onAddItem={handleAddClick}
                        onOpenItem={setActiveItem}
                        onDecrementItem={handleDecrementClick}
                        qtyByItemId={qtyByItemId}
                      />
                    </ReactRenderProfiler>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Item Options Sheet */}
      {activeItem && (
        <ItemOptionsSheet
          item={activeItem}
          onClose={() => setActiveItem(null)}
          onConfirm={(optionIds, qty) => {
            void handleAdd(activeItem, optionIds, qty);
            setActiveItem(null);
          }}
        />
      )}
      </div>
    </ReactRenderProfiler>
  );
}
