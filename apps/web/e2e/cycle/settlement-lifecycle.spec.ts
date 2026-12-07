import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { formatNaira, koboOf } from "@kiakia/domain";
import { loginAsAdmin, loginAsVendor } from "../fixtures";
import { assertStackSeeded, bootstrapSuperadmin, ok, serviceClient, signIn } from "../support/supabase";
import { assertLocalStack, cycleUsers } from "../support/cycle-env";
import { getMockTransferAttempts } from "../support/monnify-webhook";

const bankVendor = "1111222233";
const bankRider = "3333444455";
const vendorCreditKobo = 55_000;
const riderCreditKobo = 20_000;

async function createUser(
  email: string,
  name: string,
  phone: string,
  role: "vendor_owner" | "rider" | "customer",
) {
  const svc = serviceClient();
  const created = await svc.auth.admin.createUser({
    email,
    password: cycleUsers.password,
    email_confirm: true,
    user_metadata: { full_name: name, phone },
  });
  if (created.error || !created.data.user) throw new Error(`create local ${role} user: ${created.error?.message}`);
  const userId = created.data.user.id;
  if (role !== "customer") ok(await svc.from("user_roles").insert({ user_id: userId, role }), `grant ${role}`);
  return userId;
}

async function seedBalancedReleasedOrder() {
  const svc = serviceClient();
  const vendorId = await createUser(cycleUsers.vendor.email, cycleUsers.vendor.fullName, cycleUsers.vendor.phone, "vendor_owner");
  const riderId = await createUser(cycleUsers.rider.email, cycleUsers.rider.fullName, cycleUsers.rider.phone, "rider");
  const customerId = await createUser(cycleUsers.customer.email, cycleUsers.customer.fullName, cycleUsers.customer.phone, "customer");

  const vendor = ok(await svc.from("vendors").insert({
    owner_user_id: vendorId,
    name: cycleUsers.storeName,
    slug: `settlement-${cycleUsers.runId}`,
    status: "active",
    kyc_status: "approved",
    is_accepting_orders: false,
    commission_bps: 1500,
  }).select("id").single(), "create local vendor");
  ok(await svc.from("vendor_staff").insert({ vendor_id: vendor.id, user_id: vendorId, role: "vendor_owner" }), "add vendor owner");
  ok(await svc.from("riders").insert({ user_id: riderId, kyc_status: "approved", is_online: false }), "create approved rider");

  const area = ok(await svc.from("service_areas").select("id").eq("is_active", true).limit(1).single(), "select seeded test area");
  const timestamp = new Date().toISOString();
  const order = ok(await svc.from("orders").insert({
    customer_id: customerId,
    vendor_id: vendor.id,
    rider_id: riderId,
    service_area_id: area.id,
    status: "delivered",
    payment_status: "paid",
    subtotal_kobo: 80_000,
    delivery_fee_kobo: 0,
    service_fee_kobo: 0,
    discount_kobo: 0,
    total_kobo: 80_000,
    delivery_address: { line1: "Isolated settlement fixture" },
    delivery_location: "POINT(7.45 9.05)",
    placed_at: timestamp,
    accepted_at: timestamp,
    delivered_at: timestamp,
  }).select("id, code").single(), "create delivered local order");

  const accountId = async (ownerType: string, ownerId: string | null, kind: string) => {
    let query = svc.from("accounts").select("id").eq("owner_type", ownerType).eq("kind", kind);
    query = ownerId === null ? query.is("owner_id", null) : query.eq("owner_id", ownerId);
    const existing = await query.limit(1).maybeSingle();
    if (existing.error) throw new Error(`read ${ownerType}/${kind} account: ${existing.error.message}`);
    if (existing.data) return existing.data.id as string;
    return ok(await svc.from("accounts").insert({ owner_type: ownerType, owner_id: ownerId, kind }).select("id").single(), `create ${ownerType}/${kind} account`).id as string;
  };

  const [escrowId, gatewayId, revenueId, vendorAccountId, riderAccountId] = await Promise.all([
    accountId("platform", null, "escrow"),
    accountId("platform", null, "gateway"),
    accountId("platform", null, "revenue"),
    accountId("vendor", vendor.id, "available"),
    accountId("rider", riderId, "available"),
  ]);
  const captureTransactionId = randomUUID();
  ok(await svc.from("transactions").insert({
    id: captureTransactionId,
    kind: "payment_capture",
    reference: `e2e-settlement-capture-${cycleUsers.runId}`,
    order_id: order.id,
    description: "Balanced local payment-capture fixture in an isolated E2E database",
  }), "create local payment-capture transaction");
  ok(await svc.from("ledger_entries").insert([
    { transaction_id: captureTransactionId, account_id: gatewayId, direction: "debit", amount_kobo: 80_000, entry_type: "payment_capture", order_id: order.id },
    { transaction_id: captureTransactionId, account_id: escrowId, direction: "credit", amount_kobo: 80_000, entry_type: "payment_capture", order_id: order.id },
  ]), "post balanced local payment capture");

  const transactionId = randomUUID();
  ok(await svc.from("transactions").insert({
    id: transactionId,
    kind: "escrow_release",
    reference: `e2e-settlement-release-${cycleUsers.runId}`,
    order_id: order.id,
    description: "Balanced released-earnings fixture in an isolated E2E database",
  }), "create local escrow-release transaction");
  ok(await svc.from("ledger_entries").insert([
    { transaction_id: transactionId, account_id: escrowId, direction: "debit", amount_kobo: 80_000, entry_type: "escrow_release", order_id: order.id },
    { transaction_id: transactionId, account_id: vendorAccountId, direction: "credit", amount_kobo: vendorCreditKobo, entry_type: "escrow_release", order_id: order.id },
    { transaction_id: transactionId, account_id: riderAccountId, direction: "credit", amount_kobo: riderCreditKobo, entry_type: "escrow_release", order_id: order.id },
    { transaction_id: transactionId, account_id: revenueId, direction: "credit", amount_kobo: 5_000, entry_type: "escrow_release", order_id: order.id },
  ]), "post balanced local earnings fixture");
  return { vendorId: vendor.id as string, riderId, orderId: order.id as string, orderCode: order.code as string };
}

async function gotoHydrated(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

test("vendor/admin settlement UIs and authenticated rider settlement data are independently verifiable", async ({ browser }) => {
  assertLocalStack();
  await assertStackSeeded();
  const fixture = await seedBalancedReleasedOrder();
  await bootstrapSuperadmin();
  const adminContext = await browser.newContext();
  const vendorContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const vendor = await vendorContext.newPage();
  for (const context of [adminContext, vendorContext]) {
    await context.route(/https?:\/\/[^/]*\.supabase\.(co|in)\//, (route) => route.abort());
  }

  try {
    const riderSession = await signIn(cycleUsers.rider.email);
    ok(await riderSession.db.rpc("update_rider_bank_details", {
      p_bank_name: "E2E Demo Bank",
      p_account_name: cycleUsers.rider.fullName,
      p_account_number: bankRider,
    }), "save local rider payout profile");
    ok(await riderSession.db.rpc("simulate_my_payout_account_verification", { p_owner_type: "rider" }), "demo-check local rider payout profile");

    await loginAsAdmin(admin, cycleUsers.admin.email, cycleUsers.password);
    await loginAsVendor(vendor, cycleUsers.vendor.email, cycleUsers.password);
    await gotoHydrated(vendor, "/dashboard/earnings");
    await vendor.getByLabel("Bank name").fill("E2E Demo Bank");
    await vendor.getByLabel("Account name").fill(cycleUsers.vendor.fullName);
    await vendor.getByLabel("10-digit account number").fill(bankVendor);
    await vendor.getByRole("button", { name: "Save account details" }).click();
    await expect(vendor.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await vendor.getByRole("button", { name: "Run demo account check" }).click();
    await expect(vendor.getByRole("status").filter({ hasText: "Demo check complete." })).toBeVisible();
    await gotoHydrated(vendor, "/dashboard/earnings");
    await expect(vendor.getByText(/^E2E Demo Bank.*2233$/)).toBeVisible();
    await expect(vendor.locator("body")).not.toContainText(bankVendor);

    const svc = serviceClient();
    const balance = async (ownerType: string, ownerId: string | null, kind: string) => {
      let query = svc.from("accounts").select("id").eq("owner_type", ownerType).eq("kind", kind);
      query = ownerId === null ? query.is("owner_id", null) : query.eq("owner_id", ownerId);
      const account = ok(await query.single(), `read ${ownerType}/${kind} account`);
      const result = await svc.from("account_balances").select("balance_kobo").eq("account_id", account.id).maybeSingle();
      if (result.error) throw new Error(`read ${ownerType}/${kind} balance: ${result.error.message}`);
      return Number(result.data?.balance_kobo ?? 0);
    };
    const beforeVendorBalance = await balance("vendor", fixture.vendorId, "available");
    const beforeRiderBalance = await balance("rider", fixture.riderId, "available");
    const payoutEntriesBefore = await svc.from("ledger_entries").select("id", { count: "exact", head: true }).eq("entry_type", "payout");
    if (payoutEntriesBefore.error) throw new Error(`payout entry count: ${payoutEntriesBefore.error.message}`);
    const beforePayoutEntries = payoutEntriesBefore.count ?? 0;
    const payoutTransactionsBefore = await svc.from("transactions").select("id", { count: "exact", head: true }).eq("kind", "payout");
    if (payoutTransactionsBefore.error) throw new Error(`payout transaction count: ${payoutTransactionsBefore.error.message}`);
    const beforePayoutTransactions = payoutTransactionsBefore.count ?? 0;
    const beforeTransfers = await getMockTransferAttempts();
    const parts = new Intl.DateTimeFormat("en", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    const runDate = `${value("year")}-${value("month")}-${value("day")}`;

    await gotoHydrated(admin, "/admin/payouts/simulated");
    await admin.getByLabel("Run date").fill(runDate);
    await admin.getByRole("button", { name: "Build simulated preview" }).click();
    await expect(admin.getByRole("status").filter({ hasText: "Created" })).toContainText("Simulation only.");

    const previews = ok(await svc.from("simulated_settlements")
      .select("id, owner_type, owner_id, amount_kobo, status, simulation_only")
      .eq("run_date", runDate)
      .in("owner_id", [fixture.vendorId, fixture.riderId]), "read local settlement previews") as Array<{
        id: string;
        owner_type: string;
        owner_id: string;
        amount_kobo: number;
        status: string;
        simulation_only: boolean;
      }>;
    expect(previews).toHaveLength(2);
    const vendorPreview = previews.find((row) => row.owner_type === "vendor");
    const riderPreview = previews.find((row) => row.owner_type === "rider");
    expect(vendorPreview).toMatchObject({ owner_id: fixture.vendorId, amount_kobo: vendorCreditKobo, status: "scheduled", simulation_only: true });
    expect(riderPreview).toMatchObject({ owner_id: fixture.riderId, amount_kobo: riderCreditKobo, status: "scheduled", simulation_only: true });

    await gotoHydrated(vendor, "/dashboard/earnings");
    const vendorCard = vendor.locator("article").filter({ hasText: "Simulation only" }).filter({ hasText: runDate });
    await expect(vendorCard).toContainText(formatNaira(koboOf(vendorCreditKobo)));
    await expect(vendorCard).toContainText(fixture.orderCode);
    await expect(vendor.locator("article").filter({ hasText: "Available earnings" })).toContainText(formatNaira(koboOf(vendorCreditKobo)));

    const riderHistory = ok(await riderSession.db.rpc("get_my_simulated_settlements", { p_owner_type: "rider", p_limit: 20 }), "rider settlement history") as Array<{ settlement_id: string; amount_kobo: number; order_codes: string[] }>;
    expect(riderHistory).toEqual(expect.arrayContaining([expect.objectContaining({
      settlement_id: riderPreview?.id,
      amount_kobo: riderCreditKobo,
      order_codes: expect.arrayContaining([fixture.orderCode]),
    })]));
    const schedule = ok(await riderSession.db.rpc("get_my_settlement_schedule", { p_owner_type: "rider" }), "rider settlement schedule") as Array<{ timezone: string }>;
    expect(schedule[0]?.timezone).toBe("Africa/Lagos");

    const updateStatus = async (id: string, beneficiary: string, status: string) => {
      await gotoHydrated(admin, "/admin/payouts/simulated");
      const row = admin.getByRole("row").filter({ hasText: beneficiary }).filter({ hasText: runDate });
      await row.getByLabel("Next simulation status").selectOption(status);
      if (["failed", "reversed", "under_review"].includes(status)) await row.getByLabel("Reason (optional)").fill(`Independent E2E ${status}`);
      await row.getByRole("button", { name: "Update simulation" }).click();
      await expect.poll(async () => (await svc.from("simulated_settlements").select("status").eq("id", id).single()).data?.status).toBe(status);
      await expect(row.getByRole("status")).toContainText(`Simulation status changed to ${status.replaceAll("_", " ")}.`);
    };
    await updateStatus(riderPreview!.id, cycleUsers.rider.fullName, "processing");
    await updateStatus(riderPreview!.id, cycleUsers.rider.fullName, "succeeded");
    await updateStatus(riderPreview!.id, cycleUsers.rider.fullName, "reversed");
    await updateStatus(vendorPreview!.id, cycleUsers.storeName, "failed");

    const riderNotifications = ok(await riderSession.db.from("rider_notifications")
      .select("settlement_status, simulation_only, body")
      .eq("settlement_id", riderPreview!.id), "rider settlement notifications") as Array<{ settlement_status: string; simulation_only: boolean; body: string }>;
    expect(riderNotifications.map((notification) => notification.settlement_status).sort()).toEqual(["processing", "reversed", "scheduled", "succeeded"]);
    expect(riderNotifications.every((notification) => notification.simulation_only && notification.body.includes("no money was sent"))).toBe(true);

    await gotoHydrated(vendor, "/dashboard/earnings");
    await expect(vendor.locator("article").filter({ hasText: "Simulation only" }).filter({ hasText: runDate })).toContainText("failed");
    await expect(vendor.getByText(/Africa\/Lagos/)).toBeVisible();
    await gotoHydrated(admin, "/admin/payouts/simulated");
    await expect(admin.getByRole("row").filter({ hasText: cycleUsers.storeName }).filter({ hasText: runDate })).toContainText("failed");
    expect(await balance("vendor", fixture.vendorId, "available")).toBe(beforeVendorBalance);
    expect(await balance("rider", fixture.riderId, "available")).toBe(beforeRiderBalance);
    const payoutEntriesAfter = await svc.from("ledger_entries").select("id", { count: "exact", head: true }).eq("entry_type", "payout");
    if (payoutEntriesAfter.error) throw new Error(`final payout entry count: ${payoutEntriesAfter.error.message}`);
    expect(payoutEntriesAfter.count ?? 0).toBe(beforePayoutEntries);
    const payoutTransactionsAfter = await svc.from("transactions").select("id", { count: "exact", head: true }).eq("kind", "payout");
    if (payoutTransactionsAfter.error) throw new Error(`final payout transaction count: ${payoutTransactionsAfter.error.message}`);
    expect(payoutTransactionsAfter.count ?? 0).toBe(beforePayoutTransactions);
    expect(await getMockTransferAttempts()).toEqual(beforeTransfers);
  } finally {
    await Promise.allSettled([adminContext.close(), vendorContext.close()]);
  }
});
