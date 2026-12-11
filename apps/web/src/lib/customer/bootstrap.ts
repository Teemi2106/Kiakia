import "server-only";
import { cache } from "react";
import { customerPriceKobo, koboOf } from "@kiakia/domain";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { CustomerSnapshot } from "./types";

/**
 * The customer shell's cart, notifications and address come from
 * customer_bootstrap() (0089). Open cart lines are repriced from the live
 * catalogue so a saved cart displays the same total place_order() charges.
 * Wrapped in `cache()` so the layout and page share one result per request.
 *
 * The bootstrap RPC fails soft to an empty shell if its read fails.
 */
export const getCustomerBootstrap = cache(async (userId: string): Promise<CustomerSnapshot> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("customer_bootstrap");

  const cart = data?.cart;
  const address = data?.default_address;
  let lines = cart?.vendor_id ? cart.items : [];
  // Old cart snapshots and carts created before a commission change need the
  // same current prices that place_order() derives from the catalogue.
  if (cart?.vendor_id && lines.length > 0) {
    const admin = createAdminClient();
    const itemIds = [...new Set(lines.map((line) => line.menu_item_id))];
    const optionIds = [...new Set(lines.flatMap((line) =>
      Array.isArray(line.options_snapshot)
        ? line.options_snapshot.flatMap((option) =>
            option && typeof option === "object" && !Array.isArray(option) && typeof option.optionId === "string"
              ? [option.optionId]
              : [],
          )
        : [],
    ))];
    const [vendorResult, itemsResult, optionsResult] = await Promise.all([
      admin.from("vendors").select("commission_bps").eq("id", cart.vendor_id).single(),
      admin.from("menu_items").select("id, price_kobo").eq("vendor_id", cart.vendor_id).in("id", itemIds),
      optionIds.length > 0
        ? admin.from("options").select("id, price_delta_kobo").in("id", optionIds)
        : Promise.resolve({ data: [] }),
    ]);
    if (vendorResult.data && itemsResult.data && optionsResult.data) {
      const bps = vendorResult.data.commission_bps;
      const prices = new Map(itemsResult.data.map((item) => [item.id, item.price_kobo]));
      const optionPrices = new Map(optionsResult.data.map((option) => [option.id, option.price_delta_kobo]));
      lines = lines.map((line) => {
        const base = prices.get(line.menu_item_id);
        if (base === undefined) return line;
        const optionIdsForLine = Array.isArray(line.options_snapshot)
          ? line.options_snapshot.flatMap((option) =>
              option && typeof option === "object" && !Array.isArray(option) && typeof option.optionId === "string"
                ? [option.optionId]
                : [],
            )
          : [];
        const unit = customerPriceKobo(koboOf(base), bps) + optionIdsForLine.reduce(
          (sum, id) => sum + customerPriceKobo(koboOf(optionPrices.get(id) ?? 0), bps), 0,
        );
        return { ...line, unit_price_kobo: unit, line_total_kobo: unit * line.qty };
      });
    }
  }
  return {
    userId,
    cart: cart?.vendor_id
      ? { id: cart.id, vendorId: cart.vendor_id, vendorName: cart.vendor_name ?? "" }
      : null,
    lines,
    unreadCount: data?.unread_notifications ?? 0,
    addressLabel: address ? address.label || address.line1 : null,
  };
});
