"use client";

import Link from "next/link";
import { TrackEvent } from "@/app/(customer)/_components/TrackEvent";
import { usePublicVendorMenu } from "@/lib/customer/public-browse-client";
import { ReactRenderProfiler } from "@/lib/performance/ReactRenderProfiler";
import { VendorMenu } from "./VendorMenu";

export function VendorMenuClient({ slug, initialSearchQuery }: { slug: string; initialSearchQuery: string }) {
  const query = usePublicVendorMenu(slug);

  if (query.data) {
    return (
      <ReactRenderProfiler id="VendorMenuClient">
        <div data-vendor-menu-ready="true">
          <TrackEvent eventType="view_vendor" vendorId={query.data.vendor.id} />
          <VendorMenu
            vendor={query.data.vendor}
            categories={query.data.categories}
            initialSearchQuery={initialSearchQuery}
          />
        </div>
      </ReactRenderProfiler>
    );
  }

  if (query.error) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3 px-4 py-24 text-center">
        <p className="font-inter text-base font-semibold text-kk-ink">This menu is taking a while to load.</p>
        <button type="button" onClick={() => void query.refetch().catch(() => undefined)} className="rounded-full bg-kk-red px-4 py-2 font-inter text-sm font-semibold text-white">
          Try again
        </button>
        <Link href="/home" className="font-inter text-sm font-semibold text-kk-red-ink hover:underline">Back to browsing</Link>
      </div>
    );
  }

  return (
    <div aria-label="Loading vendor menu" aria-busy="true" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="h-64 animate-pulse rounded-3xl bg-kk-line/35" />
        <div className="space-y-4">
          <div className="h-10 w-2/3 animate-pulse rounded-xl bg-kk-line/35" />
          <div className="h-11 animate-pulse rounded-xl bg-kk-line/35" />
          <div className="h-52 animate-pulse rounded-3xl bg-kk-line/35" />
        </div>
      </div>
    </div>
  );
}
