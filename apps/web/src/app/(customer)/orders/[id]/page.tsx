// app/(customer)/orders/[id]/page.tsx
import { releaseWalletHoldAction, restoreCartFromOrderAction, retryPaymentAction } from "@/app/actions/orders";
import { verifySession } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { isDeliveredByStore } from "@/lib/customer/delivered-by";
import { createAdminClient } from "@/lib/supabase/admin";
import { mapMonnifyPaymentMethod, verifyTransaction } from "@/lib/monnify";
import { RealtimeRefresh } from "@/lib/realtime/RealtimeRefresh";
import { formatNaira, isTerminalStatus, koboOf, validateMonnifyPaymentReceipt } from "@kiakia/domain";
import type { Json } from "@kiakia/db";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  OrderStatusBadge,
} from "@kiakia/ui";
import type { OrderStatus } from "@kiakia/domain";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrderDetailDesktop } from "./_components/OrderDetailDesktop";
import { OrderDetailMobile } from "./_components/OrderDetailMobile";

export const metadata: Metadata = { title: "Order" };

/**
 * The Monnify webhook (supabase/functions/monnify-webhook, a Supabase Edge
 * Function — publicly reachable independent of this Next.js app's own
 * deploy/rollback state) is the source of truth for capturing a payment.
 * But it's still a server-to-server call Monnify makes on its own schedule
 * — it can be delayed, or never configured/reachable in a given
 * environment. This is the fallback half of the same "never rely on one
 * path" discipline: whenever the customer's browser lands back here on a
 * still-unpaid order (Monnify's redirectUrl, or just a manual refresh),
 * re-verify directly against Monnify's API and capture if it's actually
 * paid — same §6.3 rule the webhook already follows ("never trust a
 * webhook payload alone — re-check with the provider directly"), just
 * triggered by the redirect instead of the webhook. capture_payment() is
 * idempotent on payments.status = 'success' (0010_capture_payment.sql), so
 * this can never double-capture even if the webhook lands moments later or
 * earlier.
 */
async function tryCapturePendingPayment(orderId: string, orderCode: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("status, provider, provider_ref")
    .eq("idempotency_key", orderCode)
    .maybeSingle();

  if (!payment || payment.status === "success" || !payment.provider_ref || payment.provider !== "monnify") return false;

  let verified;
  try {
    verified = await verifyTransaction(payment.provider_ref);
  } catch (error) {
    // Monnify unreachable/erroring — leave the order as pending; the retry
    // button and/or a future webhook delivery are still there as fallbacks.
    console.error("tryCapturePendingPayment: verifyTransaction failed", error);
    return false;
  }

  if (verified.paymentStatus !== "PAID" && verified.paymentStatus !== "OVERPAID" && verified.paymentStatus !== "PARTIALLY_PAID") return false;

  const receipt = validateMonnifyPaymentReceipt(verified, {
    transactionReference: payment.provider_ref,
    paymentReference: orderCode,
  });
  if (!receipt) {
    console.error("tryCapturePendingPayment: verified Monnify receipt did not match the pending order", orderCode);
    return false;
  }

  const { error } = await admin.rpc("capture_payment", {
    p_order_id: orderId,
    p_provider: "monnify",
    p_provider_ref: receipt.transactionReference,
    p_amount_kobo: receipt.amountKobo,
    p_raw: verified as unknown as Json,
    p_idempotency_key: orderCode,
    p_channel: mapMonnifyPaymentMethod(verified.paymentMethod),
  });

  if (error) {
    console.error("tryCapturePendingPayment: capture_payment failed", error);
    return false;
  }

  return true;
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await verifySession();
  const { id } = await params;
  const supabase = await createClient();

  const ORDER_COLUMNS =
    "id, code, status, payment_status, wallet_applied_kobo, subtotal_kobo, delivery_fee_kobo, service_fee_kobo, discount_kobo, total_kobo, expected_ready_at, delivery_address, delivery_note, vendor_id";

  let { data: orderRow } = await supabase.from("orders").select(ORDER_COLUMNS).eq("id", id).maybeSingle();

  if (!orderRow) notFound();

  // See tryCapturePendingPayment()'s own comment: this is the redirect-back
  // fallback for the Monnify webhook, which can't reach this app at all in
  // local dev. Only attempted for an order actually still awaiting payment,
  // so a normal already-paid order never pays the extra Monnify round trip.
  if (orderRow.status === "draft" && orderRow.payment_status === "pending") {
    const captured = await tryCapturePendingPayment(orderRow.id, orderRow.code);
    if (captured) {
      const { data: refreshed } = await supabase.from("orders").select(ORDER_COLUMNS).eq("id", id).maybeSingle();
      if (refreshed) orderRow = refreshed;
    }
  }

  // delivery_code lives in its own table now (order_delivery_codes,
  // supabase/migrations/0022_delivery_code_off_orders.sql), RLS-scoped to
  // this order's own customer only — never the assigned rider or vendor
  // staff. For a rider/vendor-staff session that can otherwise read this
  // order row (0007_rls.sql's own "assigned rider reads that order" /
  // "vendor staff read their vendor orders" policies), this query
  // naturally returns no row, so `code` below is undefined for them — that
  // is the fix, not an oversight.
  const [{ data: vendor }, { data: rawItems }, { data: deliveryCodeRow }, { data: menuItemRows }, { data: recipientRows }, deliveredByStore] = await Promise.all([
    supabase
      .from("vendors")
      .select("name, logo_url")
      .eq("id", orderRow.vendor_id)
      .maybeSingle(),
    supabase
      .from("order_items")
      .select("id, name_snapshot, qty, line_total_kobo, menu_item_id")
      .eq("order_id", orderRow.id),
    supabase.from("order_delivery_codes").select("code").eq("order_id", orderRow.id).maybeSingle(),
    // The dish photos: this vendor's menu images, joined to the items in JS below.
    // Fetched beside the items rather than after them (it only needs the vendor).
    supabase.from("menu_items").select("id, image_url").eq("vendor_id", orderRow.vendor_id).not("image_url", "is", null),
    supabase.rpc("get_order_recipient_details", { p_order_id: orderRow.id }),
    isDeliveredByStore(supabase, orderRow.id),
  ]);

  // order_items itself has no image column — the item's photo lives on
  // menu_items, looked up separately and merged here (not a PostgREST
  // embed: packages/db/src/generated.ts has no relationship metadata for
  // any table, so `.select("...menu_items(image_url)")` doesn't type-check
  // — same pattern CartDrawer.tsx and the vendor orders list already use).
  // OrderSummaryDetails.tsx used to fall back to the VENDOR's logo for
  // every item's image when this was missing, which is wrong regardless —
  // a vendor's logo is not any specific dish's photo.
  const imageByMenuItemId = new Map((menuItemRows ?? []).map((m) => [m.id, m.image_url]));

  const items = (rawItems ?? []).map((item) => ({
    ...item,
    image_url: imageByMenuItemId.get(item.menu_item_id) ?? null,
  }));

  const order = {
    ...orderRow,
    delivery_code: deliveryCodeRow?.code ?? null,
    delivered_by_store: deliveredByStore,
    recipient_name: recipientRows?.[0]?.recipient_name ?? null,
    recipient_phone: recipientRows?.[0]?.recipient_phone ?? null,
  };

  // Check if payment is needed
  const needsPayment =
    order.status === "draft" && order.payment_status === "pending";

  // If payment is needed, show the payment retry UI
  if (needsPayment) {
    return (
      <div className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
        <RealtimeRefresh table="orders" filter={`id=eq.${order.id}`} topic={`customer-order-${order.id}`} />
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-ink-muted">Order {order.code}</p>
            {vendor && (
              <p className="text-sm text-ink-muted">from {vendor.name}</p>
            )}
          </div>
          <OrderStatusBadge status={order.status as OrderStatus} />
        </div>

        <Card className="mt-4">
          <p className="text-sm text-ink">
            Payment wasn&apos;t completed for this order.
          </p>
          {order.recipient_name && order.recipient_phone && (
            <p className="mt-2 text-sm text-ink-muted">
              Delivering to {order.recipient_name} · {order.recipient_phone}
            </p>
          )}
          {order.wallet_applied_kobo > 0 && (
            <p className="mt-2 text-sm text-ink-muted">
              {formatNaira(koboOf(order.wallet_applied_kobo))} of this order is covered by your wallet and is set aside for
              it. Your card pays the other {formatNaira(koboOf(order.total_kobo - order.wallet_applied_kobo))}. If you do not
              pay, the wallet money goes back to your wallet automatically after 30 minutes.
            </p>
          )}
          <form
            action={retryPaymentAction.bind(null, order.id)}
            className="mt-3"
          >
            <Button type="submit" className="w-full">
              {order.wallet_applied_kobo > 0
                ? `Pay ${formatNaira(koboOf(order.total_kobo - order.wallet_applied_kobo))} by card →`
                : "Complete payment →"}
            </Button>
          </form>
          {order.wallet_applied_kobo > 0 && (
            <form action={releaseWalletHoldAction.bind(null, order.id)} className="mt-2">
              <Button type="submit" variant="secondary" className="w-full">
                Pay the full amount by card instead
              </Button>
            </form>
          )}
          <form
            action={restoreCartFromOrderAction.bind(null, order.id)}
            className="mt-2"
          >
            <Button type="submit" variant="ghost" className="w-full">
              Return items to my cart
            </Button>
          </form>
        </Card>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Order Summary</CardTitle>
          </CardHeader>
          <CardBody>
            <ul className="flex flex-col gap-1">
              {(items ?? []).map((item) => (
                <li key={item.id} className="flex justify-between">
                  <span>
                    {item.qty}× {item.name_snapshot}
                  </span>
                  <span>{formatNaira(koboOf(item.line_total_kobo))}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-col gap-1 border-t border-border pt-3">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatNaira(koboOf(order.subtotal_kobo))}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery Fee</span>
                <span>{formatNaira(koboOf(order.delivery_fee_kobo))}</span>
              </div>
              <div className="flex justify-between">
                <span>Service Fee</span>
                <span>{formatNaira(koboOf(order.service_fee_kobo))}</span>
              </div>
              {order.discount_kobo > 0 && (
                <div className="flex justify-between text-positive">
                  <span>Discount</span>
                  <span>−{formatNaira(koboOf(order.discount_kobo))}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-semibold text-ink">
                <span>Total</span>
                <span>{formatNaira(koboOf(order.total_kobo))}</span>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  // For confirmed orders, show the redesigned layout
  return (
    <>
      <RealtimeRefresh
        table="orders"
        filter={`id=eq.${order.id}`}
        topic={`customer-order-${order.id}`}
        enabled={!isTerminalStatus(order.status as OrderStatus)}
      />
      <div className="hidden md:block">
        <OrderDetailDesktop order={order} vendor={vendor} items={items ?? []} />
      </div>
      <div className="md:hidden">
        <OrderDetailMobile order={order} vendor={vendor} items={items ?? []} />
      </div>
    </>
  );
}
