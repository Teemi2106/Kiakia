// app/(vendor)/_components/VendorTopNav.tsx
"use client";

import { ArrowLeftRight, ShoppingBag, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { switchToCustomerAction } from "@/app/actions/session";
import { NotificationsButton } from "@/app/_components/NotificationsButton";
import { createClient } from "@/lib/supabase/client";

// Map paths to display names
const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/orders": "Orders",
  "/menu": "Menu Management",
  "/earnings": "Earnings",
  "/history": "Order History",
  "/settings": "Store Settings",
};

export function VendorTopNav({ vendorId }: { vendorId: string | null }) {
  const pathname = usePathname();
  const [fetchedIncomingOrderCount, setFetchedIncomingOrderCount] = useState(0);
  const incomingOrderCount = vendorId ? fetchedIncomingOrderCount : 0;

  // Keep the pending-order badge live from the same vendor-scoped order rows
  // that RLS exposes to vendor staff. Only paid orders that have not yet been
  // accepted need the vendor's first response.
  useEffect(() => {
    if (!vendorId) return;

    const activeVendorId = vendorId;
    let cancelled = false;
    const supabase = createClient();
    const topic = `vendor-incoming-orders-count-${activeVendorId}`;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    async function refreshCount() {
      const { count, error } = await supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("vendor_id", activeVendorId)
        .eq("status", "placed")
        .eq("payment_status", "paid");

      if (!cancelled && !error) setFetchedIncomingOrderCount(count ?? 0);
    }

    function scheduleCountRefresh() {
      if (cancelled || refreshTimer) return;
      // Coalesce related order updates without turning the listener into a
      // polling loop or issuing one count query for each burst of DB events.
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refreshCount();
      }, 100);
    }

    function scheduleRetry() {
      if (cancelled || retryTimer) return;
      const delay = Math.min(2_000 * 2 ** retryAttempt, 30_000);
      retryAttempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void openChannel();
      }, delay);
    }

    async function openChannel() {
      if (cancelled) return;
      const stale = supabase
        .getChannels()
        .find((candidate) => candidate.topic === `realtime:${topic}`);
      if (stale) await supabase.removeChannel(stale);
      if (cancelled) return;

      channel = supabase
        .channel(topic)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "orders",
            filter: `vendor_id=eq.${activeVendorId}`,
          },
          scheduleCountRefresh,
        )
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            retryAttempt = 0;
            // Catch up after both the initial join and reconnects so an order
            // arriving between the initial count query and subscription is not missed.
            void refreshCount();
          } else if (
            status === "TIMED_OUT" ||
            status === "CHANNEL_ERROR" ||
            status === "CLOSED"
          ) {
            scheduleRetry();
          }
        });
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible" && !cancelled)
        void refreshCount();
    }

    void refreshCount();
    void openChannel();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [vendorId]);

  // Get the current page title
  const getPageTitle = () => {
    if (PAGE_TITLES[pathname]) {
      return PAGE_TITLES[pathname];
    }

    for (const [path, title] of Object.entries(PAGE_TITLES)) {
      if (pathname.startsWith(path) && path !== "/") {
        return title;
      }
    }

    const segments = pathname.split("/").filter(Boolean);
    const lastSegment = segments[segments.length - 1];
    return lastSegment
      ? lastSegment.charAt(0).toUpperCase() +
          lastSegment.slice(1).replace(/-/g, " ")
      : "Dashboard";
  };

  const pageTitle = getPageTitle();

  return (
    // `sm:left-64`/`sm:w-[calc(100%-256px)]` must match VendorSidebar's
    // rendered width (w-64 = 256px) AND its visibility breakpoint (`sm:flex`)
    // — this nav is position:fixed so it escapes the flex layout that
    // otherwise auto-offsets the main content column from the sidebar.
    // Previously this was `md:left-64` against a `sm:flex` w-56 sidebar,
    // which overlapped the sidebar between the sm/md breakpoints and left a
    // 32px gap above md — keep both in sync if either changes.
    <nav className="fixed left-0 top-0 z-40 w-full border-b border-kk-line bg-kk-card shadow-[0px_1px_2px_rgba(0,0,0,0.05)] sm:left-64 sm:w-[calc(100%-256px)]">
      <div className="flex h-14 items-center justify-between px-4 sm:h-[63px] sm:px-6">
        {/* Left Section - Title */}
        <div className="flex items-center gap-2">
          <h1 className="font-sora text-xl font-bold text-kk-ink sm:text-2xl">
            {pageTitle}
          </h1>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Switch back to customer mode */}
          <form action={switchToCustomerAction}>
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-2 text-xs font-medium text-kk-cocoa transition-colors hover:bg-kk-cream hover:text-kk-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kk-red-ink/40 sm:px-3"
              aria-label="Switch to customer view"
              title="Switch to customer view"
            >
              <ArrowLeftRight className="size-4" />
              <span className="hidden sm:inline">Customer view</span>
            </button>
          </form>

          {/* Notifications. Rendered only with a vendor in context — without
              one there is no feed to read. Until 0049 this was a bare
              <button> with no handler and a permanently-lit red dot, so it
              both did nothing and claimed unread activity that did not
              exist. */}
          <Link
            href="/dashboard/orders"
            className="relative flex items-center gap-1.5 rounded-full px-2 py-2 transition-colors hover:bg-kk-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kk-red-ink/40"
            aria-label={
              incomingOrderCount === 1
                ? "Orders, 1 incoming order needs attention"
                : `Orders, ${incomingOrderCount} incoming orders need attention`
            }
            title={`${incomingOrderCount} incoming ${incomingOrderCount === 1 ? "order" : "orders"}`}
          >
            <ShoppingBag className="size-5 text-kk-cocoa" aria-hidden="true" />
            <span className="font-inter text-xs font-semibold text-kk-cocoa sm:hidden">
              Orders
            </span>
            {incomingOrderCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-kk-red px-1 font-inter text-[10px] font-bold leading-none text-white"
              >
                {incomingOrderCount > 99 ? "99+" : incomingOrderCount}
              </span>
            )}
          </Link>

          {vendorId && (
            <NotificationsButton
              audience="vendor"
              vendorId={vendorId}
              buttonClassName="relative rounded-full p-2 transition-colors hover:bg-kk-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kk-red-ink/40"
              iconClassName="size-5 text-kk-cocoa"
              emptyMessage="Nothing here yet — new orders and delivery updates will show up as they happen."
            />
          )}

          {/* Profile Avatar - vendor mode has no /profile route (customer-only); store settings is the equivalent here */}
          <Link
            href="/dashboard/settings"
            className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-kk-hair transition-colors hover:border-kk-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kk-red-ink/40 sm:h-10 sm:w-10"
          >
            <User className="size-4 text-kk-cocoa sm:size-5" />
          </Link>
        </div>
      </div>
    </nav>
  );
}
