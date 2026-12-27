import { formatNaira, koboOf } from "@kiakia/domain";
import type { Metadata } from "next";
import Link from "next/link";
import { requireFinanceContext } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMoneySummary } from "@/lib/admin/finance";
import { formatSettlementDateTime } from "@/lib/settlement-format";
import { PageHeader } from "../../../_components/PageHeader";
import { firstParam, type SearchParams } from "../../../_components/search-params";
import { DailySettlementScheduleForm, SettlementPolicyForm, SettlementPreviewForm, SettlementTransitionForm } from "./SettlementControls";
import { SettlementExportForm } from "./SettlementExportForm";

export const metadata: Metadata = { title: "Settlement simulations" };

export default async function SimulatedSettlementsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireFinanceContext();
  const raw = await searchParams;
  const search = firstParam(raw.q)?.toLowerCase() ?? "";
  const statusFilter = firstParam(raw.status) ?? "";
  const ownerTypeFilter = firstParam(raw.ownerType) ?? "";
  const fromFilter = firstParam(raw.from) ?? "";
  const toFilter = firstParam(raw.to) ?? "";
  const admin = createAdminClient();
  const [policyResult, settlementsResult, eventsResult, vendorProfilesResult, riderProfilesResult, monitoringResult, reconciliationResult, money] = await Promise.all([
    admin.rpc("get_settlement_policy"),
    admin.from("simulated_settlements").select("*").order("created_at", { ascending: false }).limit(200),
    admin.from("settlement_events").select("id, settlement_id, previous_status, new_status, reason, actor_id, created_at").order("created_at", { ascending: false }).limit(30),
    admin.from("vendor_payout_profiles").select("vendor_id, verification_status"),
    admin.from("riders").select("user_id, bank_verification_status"),
    admin.rpc("admin_settlement_schedule_monitoring"),
    admin.rpc("admin_settlement_reconciliation_report"),
    getMoneySummary("all"),
  ]);
  for (const result of [policyResult, settlementsResult, eventsResult, vendorProfilesResult, riderProfilesResult, monitoringResult, reconciliationResult]) {
    if (result.error) throw new Error(result.error.message);
  }
  const policy = policyResult.data?.[0];
  if (!policy) throw new Error("Settlement policy is not configured");
  const settlements = settlementsResult.data ?? [];
  const events = eventsResult.data ?? [];
  type Schedule = { owner_type: "vendor" | "rider"; enabled: boolean; paused: boolean; scheduled_time: string; timezone: string; active_from_date: string };
  type ScheduledRun = { owner_type: "vendor" | "rider"; run_date: string; status: string; attempt_count: number; created_count: number; exception_count: number; amount_kobo: number; last_error: string | null; scheduled_for: string; created_at: string; completed_at: string | null };
  type SchedulerMonitoring = { schedules?: Schedule[]; run_counts?: Record<string, number>; recent_runs?: ScheduledRun[]; cron_jobs?: { jobname: string; schedule: string; active: boolean }[] };
  type Reconciliation = { runs?: { owner_type: string; run_date: string; status: string; exception_count: number; last_error: string | null }[]; settlement_exceptions?: { id: string; owner_type: string; owner_id: string; run_date: string; amount_kobo: number; status: string; reason: string | null }[]; unallocated_earnings?: number };
  const monitoring = (monitoringResult.data ?? {}) as unknown as SchedulerMonitoring;
  const reconciliation = (reconciliationResult.data ?? {}) as unknown as Reconciliation;
  const scheduleByType = new Map((monitoring.schedules ?? []).map((row) => [row.owner_type, row]));
  const scheduleRows = ["vendor", "rider"].map((type) => scheduleByType.get(type as "vendor" | "rider")).filter((row): row is Schedule => Boolean(row));
  const settlementIds = settlements.map((row) => row.id);
  const vendorIds = [...new Set([...settlements.filter((row) => row.owner_type === "vendor").map((row) => row.owner_id), ...(vendorProfilesResult.data ?? []).map((row) => row.vendor_id)])];
  const riderIds = [...new Set([...settlements.filter((row) => row.owner_type === "rider").map((row) => row.owner_id), ...(riderProfilesResult.data ?? []).map((row) => row.user_id)])];
  const [vendorResult, riderResult, itemResult] = await Promise.all([
    vendorIds.length ? admin.from("vendors").select("id, name").in("id", vendorIds) : Promise.resolve({ data: [], error: null }),
    riderIds.length ? admin.from("profiles").select("id, full_name").in("id", riderIds) : Promise.resolve({ data: [], error: null }),
    settlementIds.length ? admin.from("settlement_items").select("settlement_id, order_id").in("settlement_id", settlementIds) : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [vendorResult, riderResult, itemResult]) {
    if (result.error) throw new Error(result.error.message);
  }
  const orderIds = [...new Set((itemResult.data ?? []).map((row) => row.order_id))];
  const ordersResult = orderIds.length ? await admin.from("orders").select("id, code").in("id", orderIds) : { data: [], error: null };
  if (ordersResult.error) throw new Error(ordersResult.error.message);
  const ownerNames = new Map<string, string>();
  for (const vendor of vendorResult.data ?? []) ownerNames.set(vendor.id, vendor.name);
  for (const rider of riderResult.data ?? []) ownerNames.set(rider.id, rider.full_name ?? "Rider");
  const orderCodes = new Map((ordersResult.data ?? []).map((order) => [order.id, order.code]));
  const settlementOrders = new Map<string, string[]>();
  for (const item of itemResult.data ?? []) {
    const code = orderCodes.get(item.order_id);
    if (code) settlementOrders.set(item.settlement_id, [...(settlementOrders.get(item.settlement_id) ?? []), code]);
  }
  const verificationRows = [...(vendorProfilesResult.data ?? []).map((row) => row.verification_status), ...(riderProfilesResult.data ?? []).map((row) => row.bank_verification_status)];
  const countStatus = (status: string) => settlements.filter((row) => row.status === status).length;
  const verified = verificationRows.filter((status) => status === "simulated_verified").length;
  const needsReview = verificationRows.length - verified;
  const amountByStatus = (status: string) => settlements.filter((row) => row.status === status).reduce((sum, row) => sum + Number(row.amount_kobo), 0);
  const needsVerification = [
    ...(vendorProfilesResult.data ?? []).filter((row) => row.verification_status !== "simulated_verified").map((row) => ({ id: row.vendor_id, type: "vendor", status: row.verification_status })),
    ...(riderProfilesResult.data ?? []).filter((row) => row.bank_verification_status !== "simulated_verified").map((row) => ({ id: row.user_id, type: "rider", status: row.bank_verification_status })),
  ];
  const filteredSettlements = settlements.filter((row) => {
    if (statusFilter && row.status !== statusFilter) return false;
    if (ownerTypeFilter && row.owner_type !== ownerTypeFilter) return false;
    if (fromFilter && row.run_date < fromFilter) return false;
    if (toFilter && row.run_date > toFilter) return false;
    const searchable = `${ownerNames.get(row.owner_id) ?? ""} ${row.owner_id} ${(settlementOrders.get(row.id) ?? []).join(" ")}`.toLowerCase();
    return !search || searchable.includes(search);
  });

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <PageHeader title="Settlement simulations" description="Review payout readiness and test settlement workflows. Every result here is simulated; this page cannot send a bank transfer or post a ledger payout." />
      <p className="text-sm text-ink-muted"><Link href="/admin/payouts" className="text-brand-600 hover:underline">Back to manual payouts</Link> · Existing manual transfer recording remains separate.</p>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Finance overview">
        <Metric title="Processed all time" value={formatNaira(koboOf(money.processedKobo))} note="Customer funds processed, not profit" />
        <Metric title="Delivered gross sales" value={formatNaira(koboOf(money.deliveredGmvKobo))} note={`${money.deliveredOrders} delivered orders; GMV, not platform revenue`} />
        <Metric title="Platform earnings" value={formatNaira(koboOf(money.platformEarningsKobo))} note="Ledger-derived, not gross sales" />
        <Metric title="Pending for open orders" value={formatNaira(koboOf(money.heldInEscrowKobo))} note="Funds held for open orders" />
        <Metric title="Owed to vendors" value={formatNaira(koboOf(money.owedToVendorsKobo))} note="Current vendor available balances" />
        <Metric title="Owed to riders" value={formatNaira(koboOf(money.owedToRidersKobo))} note="Current rider available balances" />
        <Metric title="Simulated success / failure" value={`${countStatus("succeeded")} / ${countStatus("failed")}`} note={`${countStatus("reversed")} reversed · ${countStatus("under_review")} need review`} />
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised p-4">
        <div><h2 className="font-semibold">Scheduled preview worker: {monitoring.cron_jobs?.some((job) => job.active) ? "configured" : "not configured"}</h2><p className="text-sm text-ink-muted">Vendor and rider daily preview schedules can be enabled independently. No Monnify disbursement or ledger debit is performed.</p></div>
        <span className="rounded-full border border-border px-3 py-1 text-xs">Simulation only</span>
      </section>

      <section className="space-y-3">
        <div><h2 className="text-lg font-semibold">Daily scheduled previews</h2><p className="text-sm text-ink-muted">Runs use Africa/Lagos time. Schedules start disabled and can be paused separately by beneficiary type.</p></div>
        <div className="grid gap-3 lg:grid-cols-2">
          {scheduleRows.map((schedule) => <DailySettlementScheduleForm key={schedule.owner_type} ownerType={schedule.owner_type} schedule={schedule} />)}
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-ink-muted">{["queued", "claimed", "running", "failed", "needs_attention"].map((status) => <span key={status} className="rounded-full border border-border px-3 py-1">{status.replaceAll("_", " ")}: {monitoring.run_counts?.[status] ?? 0}</span>)}</div>
        <div className="overflow-x-auto rounded-xl border border-border bg-surface-raised"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-surface-sunken"><tr>{["Type", "Run date", "Status", "Attempt", "Previews", "Exceptions", "Amount", "Last error"].map((head) => <th key={head} className="px-3 py-3">{head}</th>)}</tr></thead><tbody className="divide-y divide-border">{(monitoring.recent_runs ?? []).map((run) => <tr key={`${run.owner_type}:${run.run_date}`}><td className="px-3 py-2 capitalize">{run.owner_type}</td><td className="px-3 py-2">{run.run_date}</td><td className="px-3 py-2 capitalize">{run.status.replaceAll("_", " ")}</td><td className="px-3 py-2">{run.attempt_count}</td><td className="px-3 py-2">{run.created_count}</td><td className="px-3 py-2">{run.exception_count}</td><td className="px-3 py-2">{formatNaira(koboOf(Number(run.amount_kobo)))}</td><td className="max-w-64 px-3 py-2 text-xs">{run.last_error ?? "-"}</td></tr>)}{(monitoring.recent_runs ?? []).length === 0 && <tr><td colSpan={8} className="px-3 py-4 text-ink-muted">No scheduled runs yet.</td></tr>}</tbody></table></div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3"><h2 className="text-lg font-semibold">Preview cadence</h2><SettlementPolicyForm policy={policy} /></div>
        <div className="space-y-3"><h2 className="text-lg font-semibold">Create a preview</h2><p className="text-sm text-ink-muted">The preview allocates existing delivery-confirmed ledger credits once. It does not change those credits or the available balance.</p><SettlementPreviewForm /></div>
      </section>

      <section className="rounded-xl border border-border bg-surface-raised p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Beneficiary account readiness</h2><p className="text-sm text-ink-muted">No account numbers are shown on this page. The demo check is not a bank verification.</p></div><p className="text-sm">{verified} demo checked · {needsReview} not checked</p></div>
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-ink-muted">{["unverified", "requires_reverification", "simulated_verified"].map((status) => <span key={status} className="rounded-full border border-border px-3 py-1">{status.replaceAll("_", " ")}: {verificationRows.filter((row) => row === status).length}</span>)}</div>
        {needsVerification.length ? <ul className="mt-3 grid gap-2 sm:grid-cols-2">{needsVerification.slice(0, 20).map((owner) => <li key={`${owner.type}:${owner.id}`} className="rounded-lg border border-border px-3 py-2 text-sm"><Link className="text-brand-600 hover:underline" href={`/admin/${owner.type === "vendor" ? "vendors" : "riders"}/${owner.id}`}>{ownerNames.get(owner.id) ?? owner.type}</Link><span className="ml-2 text-xs capitalize text-ink-muted">{owner.status.replaceAll("_", " ")}</span></li>)}</ul> : <p className="mt-3 text-sm text-ink-muted">All saved payout profiles have a demo check.</p>}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="text-lg font-semibold">Settlement runs</h2><SettlementExportForm from={fromFilter} to={toFilter} status={statusFilter} ownerType={ownerTypeFilter} /></div>
        <form method="get" className="grid gap-2 rounded-xl border border-border bg-surface-raised p-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="grid gap-1 text-xs">Search vendor, rider, ID or order<input type="search" name="q" defaultValue={search} className="rounded border border-border px-2 py-2 text-base lg:text-xs" /></label>
          <label className="grid gap-1 text-xs">Beneficiary<select name="ownerType" defaultValue={ownerTypeFilter} className="rounded border border-border px-2 py-2"><option value="">All</option><option value="vendor">Vendor</option><option value="rider">Rider</option></select></label>
          <label className="grid gap-1 text-xs">Status<select name="status" defaultValue={statusFilter} className="rounded border border-border px-2 py-2"><option value="">All</option>{["scheduled", "processing", "succeeded", "failed", "reversed", "under_review"].map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></label>
          <label className="grid gap-1 text-xs">From date<input type="date" name="from" defaultValue={fromFilter} className="rounded border border-border px-2 py-2" /></label>
          <label className="grid gap-1 text-xs">To date<input type="date" name="to" defaultValue={toFilter} className="rounded border border-border px-2 py-2" /></label>
          <button className="rounded bg-brand-600 px-3 py-2 text-sm font-semibold text-white">Apply filters</button>
        </form>
        {filteredSettlements.length === 0 ? <p className="rounded-xl border border-border bg-surface-raised p-5 text-sm text-ink-muted">No settlement previews match these filters.</p> : (
          <div className="overflow-x-auto rounded-xl border border-border bg-surface-raised"><table className="w-full min-w-[950px] text-left text-sm"><thead className="bg-surface-sunken"><tr>{["Beneficiary", "Run date", "Orders", "Amount", "Status", "Scheduled", "Review"].map((head) => <th key={head} className="px-3 py-3 font-semibold">{head}</th>)}</tr></thead><tbody className="divide-y divide-border">
            {filteredSettlements.map((row) => <tr key={row.id}><td className="px-3 py-3"><Link href={`/admin/${row.owner_type === "vendor" ? "vendors" : "riders"}/${row.owner_id}`} className="text-brand-600 hover:underline">{ownerNames.get(row.owner_id) ?? row.owner_type}</Link> <span className="text-xs text-ink-muted">({row.owner_type})</span></td><td className="px-3 py-3">{row.run_date}</td><td className="max-w-48 px-3 py-3 text-xs">{settlementOrders.get(row.id)?.join(", ") ?? "-"}</td><td className="px-3 py-3">{formatNaira(koboOf(Number(row.amount_kobo)))}</td><td className="px-3 py-3 capitalize">{row.status.replaceAll("_", " ")}</td><td className="px-3 py-3">{formatSettlementDateTime(row.scheduled_for)} WAT</td><td className="px-3 py-3">{row.review_reason?.replaceAll("_", " ") ?? "-"}<SettlementTransitionForm id={row.id} status={row.status} /></td></tr>)}
          </tbody></table></div>
        )}
        <p className="text-xs text-ink-muted">Showing {filteredSettlements.length} matching records from the {settlements.length} most recent runs loaded. Simulated scheduled total: {formatNaira(koboOf(amountByStatus("scheduled")))} · simulated processing total: {formatNaira(koboOf(amountByStatus("processing")))}.</p>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-surface-raised p-4">
        <h2 className="text-lg font-semibold">Reconciliation exceptions</h2>
        <p className="text-sm text-ink-muted">Unallocated released earnings: {formatNaira(koboOf(Number(reconciliation.unallocated_earnings ?? 0)))}. These balances remain in the authoritative ledger.</p>
        {reconciliation.runs?.length || reconciliation.settlement_exceptions?.length ? (
          <ul className="space-y-2 text-sm">
            {(reconciliation.runs ?? []).map((run, index) => <li key={`run:${run.owner_type}:${run.run_date}:${index}`} className="rounded border border-border p-3"><strong className="capitalize">{run.owner_type} run {run.run_date}</strong> · {run.status.replaceAll("_", " ")} · {run.exception_count} exception(s){run.last_error ? ` · ${run.last_error}` : ""}</li>)}
            {(reconciliation.settlement_exceptions ?? []).map((row) => <li key={row.id} className="rounded border border-border p-3"><strong className="capitalize">{row.owner_type} settlement {row.run_date}</strong> · {row.status.replaceAll("_", " ")} · {row.reason?.replaceAll("_", " ") ?? "needs review"}</li>)}
          </ul>
        ) : <p className="text-sm text-ink-muted">No scheduled-run or beneficiary exceptions are reported.</p>}
      </section>

      <section className="space-y-3"><h2 className="text-lg font-semibold">Recent settlement audit</h2><div className="divide-y divide-border rounded-xl border border-border bg-surface-raised">{events.length ? events.map((event) => <div key={event.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm"><span>{event.previous_status ?? "created"} → {event.new_status} · {event.reason ?? "No reason"}</span><time className="text-ink-muted">{new Date(event.created_at).toLocaleString("en-NG")}</time></div>) : <p className="px-4 py-4 text-sm text-ink-muted">No settlement events yet.</p>}</div></section>
    </div>
  );
}

function Metric({ title, value, note }: { title: string; value: string; note: string }) {
  return <article className="rounded-xl border border-border bg-surface-raised p-4"><p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{title}</p><p className="mt-2 text-xl font-semibold text-ink">{value}</p><p className="mt-1 text-xs text-ink-muted">{note}</p></article>;
}
