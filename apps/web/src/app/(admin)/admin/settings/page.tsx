import { getDispatchSettings, listRecentDispatchChanges } from "@/lib/admin/dispatch";
import { getPlatformFees, listRecentFeeChanges } from "@/lib/admin/platform-fees";
import { getDeliveryFeeSettings, listServiceAreas } from "@/lib/admin/settings";
import { canManageFinance, requireAdminContext } from "@/lib/auth/dal";
import { Badge, EmptyState } from "@kiakia/ui";
import type { Metadata } from "next";
import { formatDateTime } from "../../_components/format";
import { PageHeader } from "../../_components/PageHeader";
import { Fields, Section } from "../../_components/Section";
import { DeliveryFeesSection } from "./_components/DeliveryFeesSection";
import { PlatformFeesSection } from "./_components/PlatformFeesSection";
import { RiderMatchingSection } from "./_components/RiderMatchingSection";
import { ServiceAreaForm } from "./_components/ServiceAreaForm";

export const metadata: Metadata = { title: "Settings" };

export default async function AdminSettingsPage() {
  await requireAdminContext();
  const financeAccess = await canManageFinance();

  const deliveryFeesResult = getDeliveryFeeSettings().then(
    (fees) => ({ fees, error: null as Error | null }),
    (error: unknown) => ({ fees: null, error: error instanceof Error ? error : new Error("Unknown error") }),
  );

  const [areas, deliveryFees, fees, changes, dispatch, dispatchChanges] = await Promise.all([
    listServiceAreas(),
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
        description="The fees KiaKia charges, how orders are matched to riders, and where it delivers. Delivery fees apply across all areas. You can also switch an area on or off; area boundaries cannot be changed here."
      />

      <PlatformFeesSection fees={fees} changes={changes} canEdit={financeAccess} />

      <DeliveryFeesSection fees={deliveryFees.fees} canEdit={financeAccess} />

      <RiderMatchingSection settings={dispatch} changes={dispatchChanges} canEdit />

      <div id="delivery-areas" className="flex scroll-mt-4 flex-col gap-6">
      {areas.length === 0 ? (
        <EmptyState title="No delivery areas set up" description="Delivery areas are added by the technical team." />
      ) : (
        areas.map((area) => (
          <Section
            key={area.id}
            title={/dev test area|not a real launch polygon/i.test(area.name) ? "Delivery area" : area.name}
            aside={
              <span className="flex items-center gap-2">
                {area.launchedAt && <span className="text-xs text-ink-muted">Launched {formatDateTime(area.launchedAt)}</span>}
                <Badge tone={area.isActive ? "positive" : "neutral"}>{area.isActive ? "Active" : "Inactive"}</Badge>
              </span>
            }
          >
            {financeAccess ? (
              <ServiceAreaForm area={area} />
            ) : (
              <>
                <Fields
                  items={[{ label: "Status", value: area.isActive ? "Active" : "Inactive" }]}
                />
                <p className="mt-3 text-sm text-ink-muted">Only finance admins and superadmins can switch a delivery area on or off. Ask one of them.</p>
              </>
            )}
          </Section>
        ))
      )}
      </div>
    </div>
  );
}
