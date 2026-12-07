import { getDispatchSettings, listRecentDispatchChanges } from "@/lib/admin/dispatch";
import { getPlatformFees, listRecentFeeChanges } from "@/lib/admin/platform-fees";
import { getDeliveryFeeSettings } from "@/lib/admin/settings";
import { canManageFinance, requireAdminContext } from "@/lib/auth/dal";
import type { Metadata } from "next";
import { PageHeader } from "../../_components/PageHeader";
import { DeliveryFeesSection } from "./_components/DeliveryFeesSection";
import { PlatformFeesSection } from "./_components/PlatformFeesSection";
import { RiderMatchingSection } from "./_components/RiderMatchingSection";

export const metadata: Metadata = { title: "Settings" };

export default async function AdminSettingsPage() {
  await requireAdminContext();
  const financeAccess = await canManageFinance();

  const deliveryFeesResult = getDeliveryFeeSettings().then(
    (fees) => ({ fees, error: null as Error | null }),
    (error: unknown) => ({ fees: null, error: error instanceof Error ? error : new Error("Unknown error") }),
  );

  const [deliveryFees, fees, changes, dispatch, dispatchChanges] = await Promise.all([
    deliveryFeesResult,
    getPlatformFees(),
    listRecentFeeChanges(),
    getDispatchSettings(),
    listRecentDispatchChanges(),
  ]);

  if (deliveryFees.error) {
    console.error("[admin/settings] Failed to load global delivery fee settings", deliveryFees.error);
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <PageHeader
        title="Settings"
        description="The fees KiaKia charges and how orders are matched to riders. Delivery fees apply across all delivery areas."
      />

      <PlatformFeesSection fees={fees} changes={changes} canEdit={financeAccess} />

      <DeliveryFeesSection fees={deliveryFees.fees} canEdit={financeAccess} />

      <RiderMatchingSection settings={dispatch} changes={dispatchChanges} canEdit />
    </div>
  );
}
