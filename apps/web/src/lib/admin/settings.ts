import "server-only";
import { requireAdminContext } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { unwrap } from "./lookups";

export interface ServiceAreaView {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly launchedAt: string | null;
}

export interface DeliveryFeeSettings {
  readonly baseDeliveryFeeKobo: number;
  readonly perKmFeeKobo: number;
  readonly riderBaseFeeKobo: number;
  readonly riderPerKmFeeKobo: number;
}

const DELIVERY_FEE_KEYS = [
  "delivery_base_fee_kobo",
  "delivery_per_km_fee_kobo",
  "rider_base_fee_kobo",
  "rider_per_km_fee_kobo",
] as const;

/** One set of delivery and rider rates shared by every delivery area. */
export async function getDeliveryFeeSettings(): Promise<DeliveryFeeSettings> {
  await requireAdminContext();
  const rows =
    unwrap(
      await createAdminClient()
        .from("platform_settings")
        .select("key, value_int")
        .in("key", [...DELIVERY_FEE_KEYS]),
    ) ?? [];
  const values = new Map(rows.map((row) => [row.key, Number(row.value_int)]));
  const value = (key: (typeof DELIVERY_FEE_KEYS)[number]) => {
    const found = values.get(key);
    if (found === undefined) throw new Error("Global delivery fee settings are not configured.");
    return found;
  };

  return {
    baseDeliveryFeeKobo: value("delivery_base_fee_kobo"),
    perKmFeeKobo: value("delivery_per_km_fee_kobo"),
    riderBaseFeeKobo: value("rider_base_fee_kobo"),
    riderPerKmFeeKobo: value("rider_per_km_fee_kobo"),
  };
}

/** Every service area, active first. The polygon is not loaded: geometry is not editable here. */
export async function listServiceAreas(): Promise<ServiceAreaView[]> {
  await requireAdminContext();
  const rows =
    unwrap(
      await createAdminClient()
        .from("service_areas")
        .select("id, name, is_active, launched_at")
        .order("is_active", { ascending: false })
        .order("name"),
    ) ?? [];

  return rows.map((area) => ({
    id: area.id,
    name: area.name,
    isActive: area.is_active,
    launchedAt: area.launched_at,
  }));
}
