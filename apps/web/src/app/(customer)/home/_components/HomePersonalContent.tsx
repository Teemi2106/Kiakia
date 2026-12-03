import { TERMINAL_STATUSES, type OrderStatus } from "@kiakia/domain";
import { Suspense } from "react";
import { getOptionalSession } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDefaultAddressLocation } from "@/lib/customer/default-address";
import { HomeRealtimeRefresh } from "../../_components/HomeRealtimeRefresh";
import { ActiveOrderCard, type ActiveOrder } from "./ActiveOrderCard";
import { HomeCustomerBrowseLocationSync } from "./HomeCustomerBrowseLocationSync";
import { HomeGreeting } from "./HomeGreeting";
import { RecommendedSection } from "./RecommendedSection";

const TERMINAL_STATUS_LIST = Array.from(TERMINAL_STATUSES).join(",");

export interface BrowseLocationPreference {
  state: string | null;
  coords: { lat: number; lng: number } | null;
}

/** Account-only reads stream after the public browse shell and cache can render. */
export async function HomePersonalContent({
  fallbackLocation,
}: {
  fallbackLocation: BrowseLocationPreference;
}) {
  const session = await getOptionalSession();
  if (!session) {
    return (
      <>
        <HomeCustomerBrowseLocationSync state={fallbackLocation.state} coords={fallbackLocation.coords} />
        <HomeGreeting firstName={null} />
      </>
    );
  }

  const supabase = await createClient();
  const [{ data: customerAddress }, { data: profile }, { data: activeOrderRows }] = await Promise.all([
    getDefaultAddressLocation(session.userId),
    supabase.from("profiles").select("full_name").eq("id", session.userId).maybeSingle(),
    supabase
      .from("orders")
      .select("id, code, status, total_kobo, vendor_id, expected_ready_at")
      .eq("customer_id", session.userId)
      .not("status", "in", `(${TERMINAL_STATUS_LIST})`)
      .neq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const orders = activeOrderRows ?? [];
  const newestOrder = orders[0] ?? null;
  const [{ data: vendor }, firstName] = await Promise.all([
    newestOrder
      ? supabase.from("vendors").select("name").eq("id", newestOrder.vendor_id).maybeSingle()
      : Promise.resolve({ data: null }),
    Promise.resolve(firstNameOf(profile?.full_name)),
  ]);
  const customerState = customerAddress?.state?.trim() || fallbackLocation.state;
  const customerCoords = customerAddress?.location_lat != null && customerAddress.location_lng != null
    ? { lat: customerAddress.location_lat, lng: customerAddress.location_lng }
    : fallbackLocation.coords;

  return (
    <>
      <HomeCustomerBrowseLocationSync state={customerState} coords={customerCoords} />
      <HomeRealtimeRefresh customerId={session.userId} />
      <HomeGreeting firstName={firstName} />
      {newestOrder && (
        <div className="mt-4">
          <ActiveOrderCard
            order={toActiveOrder(newestOrder, vendor?.name ?? null)}
            otherActiveCount={Math.max(orders.length - 1, 0)}
          />
        </div>
      )}
      <Suspense fallback={<div className="h-56 animate-pulse rounded-[2rem] bg-kk-line/30" />}>
        <RecommendedSection />
      </Suspense>
    </>
  );
}

function firstNameOf(fullName: string | null | undefined): string | null {
  const first = (fullName ?? "").trim().split(/\s+/)[0];
  return first || null;
}

function toActiveOrder(
  row: { id: string; code: string; status: string; total_kobo: number; expected_ready_at?: string | null },
  vendorName: string | null,
): ActiveOrder {
  return {
    id: row.id,
    code: row.code,
    status: row.status as OrderStatus,
    total_kobo: row.total_kobo,
    vendorName,
    expected_ready_at: row.expected_ready_at,
  };
}
