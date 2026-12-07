// app/(vendor)/earnings/page.tsx
import { getVendorForCurrentUser, requireVendorContext } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeVendorPendingEscrowKobo } from "@/lib/vendor-escrow";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EarningsDesktop } from "./_components/EarningsDesktop";
import { EarningsMobile } from "./_components/EarningsMobile";
import { VendorSettlementPanel, type SettlementScheduleView, type VendorPayoutProfileView, type VendorSettlementView } from "./_components/VendorSettlementPanel";

export const metadata: Metadata = { title: "Earnings" };

/**
 * `accounts` and `ledger_entries` have ALL privileges revoked from
 * `authenticated` (supabase/migrations/0007_rls.sql) — there is no vendor-
 * facing RLS policy on either table, so the user-scoped client silently
 * errors on both reads. This page reads them via the admin (service-role)
 * client instead, same reasoning as the (admin) pages, but every query below
 * is scoped by `.eq("owner_id", vendor.id)` / `.in("account_id", accountIds)`
 * derived from that — the WHERE clause is what enforces "this vendor's own
 * balances only" now that RLS no longer does.
 *
 * requireVendorContext() is called explicitly here (not just
 * getVendorForCurrentUser(), which only verifies a session exists, not a
 * vendor role or active vendor mode) for the same defense-in-depth reasoning
 * as the (admin) pages — don't rely solely on (vendor)/layout.tsx having run.
 */
export default async function VendorEarningsPage() {
  await requireVendorContext();

  const vendor = await getVendorForCurrentUser();
  if (!vendor) notFound();

  const supabase = await createClient();
  const admin = createAdminClient();

  // The accounts lookup and the derived pending figure are independent (no
  // vendor-scoped `pending_payout` account is ever created, see
  // lib/vendor-escrow.ts's header - pending is derived from live orders), so
  // they go out together; the balances and the ledger page both need the
  // account ids and then go out together too. Four round trips in a row before.
  const [accountsResult, pendingKobo] = await Promise.all([
    admin.from("accounts").select("id, kind").eq("owner_type", "vendor").eq("owner_id", vendor.id),
    computeVendorPendingEscrowKobo(supabase, admin, vendor.id, vendor.commission_bps),
  ]);

  const [profileResult, settlementResult, scheduleResult, periodsResult] = await Promise.all([
    supabase.rpc("get_my_payout_profile", { p_owner_type: "vendor" }),
    supabase.rpc("get_my_simulated_settlements", { p_owner_type: "vendor", p_limit: 20 }),
    supabase.rpc("get_my_settlement_schedule", { p_owner_type: "vendor" }),
    supabase.rpc("get_vendor_earnings_periods"),
  ]);
  if (profileResult.error || settlementResult.error || scheduleResult.error || periodsResult.error) {
    throw new Error(profileResult.error?.message ?? settlementResult.error?.message ?? scheduleResult.error?.message ?? periodsResult.error?.message ?? "Could not load settlement details");
  }
  const profile = profileResult.data as unknown as VendorPayoutProfileView;
  const settlements = (settlementResult.data ?? []) as unknown as VendorSettlementView[];
  const schedule = ((scheduleResult.data ?? [])[0] ?? null) as SettlementScheduleView | null;
  const periods = periodsResult.data?.[0] ?? { today_kobo: 0, week_kobo: 0, month_kobo: 0, settled_kobo: 0 };

  if (accountsResult.error) {
    throw new Error(accountsResult.error.message);
  }

  const accounts = accountsResult.data ?? [];
  const accountIds = accounts.map((a) => a.id);

  const [balancesResult, payoutsResult] = accountIds.length
    ? await Promise.all([
        admin.from("account_balances").select("account_id, balance_kobo").in("account_id", accountIds),
        admin
          .from("ledger_entries")
          .select("id, amount_kobo, direction, entry_type, created_at, order_id")
          .in("account_id", accountIds)
          .order("created_at", { ascending: false })
          .limit(50),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];

  if (balancesResult.error) {
    throw new Error(balancesResult.error.message);
  }
  if (payoutsResult.error) {
    throw new Error(payoutsResult.error.message);
  }
  const orderIds = [...new Set((payoutsResult.data ?? []).flatMap((row) => row.order_id ? [row.order_id] : []))];
  const orderCodeResult = orderIds.length ? await admin.from("orders").select("id, code").in("id", orderIds) : { data: [], error: null };
  if (orderCodeResult.error) throw new Error(orderCodeResult.error.message);
  const orderCodes = new Map((orderCodeResult.data ?? []).map((order) => [order.id, order.code]));

  const availableAccountId = accounts.find((a) => a.kind === "available")?.id;
  const availableKobo = (balancesResult.data ?? []).find((b) => b.account_id === availableAccountId)?.balance_kobo ?? 0;
  const realPayouts = payoutsResult.data;

  const payouts = (realPayouts || []).map((payout) => ({ ...payout, order_code: payout.order_id ? orderCodes.get(payout.order_id) ?? null : null }));

  return (
    <>
      <div className="hidden lg:block">
        <EarningsDesktop
          availableKobo={availableKobo}
          pendingKobo={pendingKobo}
          payouts={payouts}
        />
      </div>
      <div className="lg:hidden">
        <EarningsMobile
          availableKobo={availableKobo}
          pendingKobo={pendingKobo}
          payouts={payouts}
        />
      </div>
      <VendorSettlementPanel profile={profile} settlements={settlements} schedule={schedule} availableKobo={availableKobo} pendingKobo={pendingKobo} todayKobo={periods.today_kobo} weekKobo={periods.week_kobo} monthKobo={periods.month_kobo} settledKobo={periods.settled_kobo} />
    </>
  );
}
