"use client";

import { formatNaira, koboOf } from "@kiakia/domain";
import { useActionState } from "react";
import { saveVendorPayoutProfileAction, verifyVendorPayoutProfileAction } from "@/app/actions/vendor-settlements";
import { formatSettlementDateTime } from "@/lib/settlement-format";

export interface VendorPayoutProfileView {
  bank_name: string | null;
  account_name: string | null;
  masked_account_number: string | null;
  verification_status: string;
  verified_at: string | null;
  history: Array<{ action: string; bank_name: string; account_name: string; new_account_last4: string | null; created_at: string }>;
}

export interface VendorSettlementView {
  settlement_id: string;
  amount_kobo: number;
  status: string;
  run_date: string;
  scheduled_for: string;
  review_reason: string | null;
  order_codes: string[];
}

export interface SettlementScheduleView {
  scheduled_time: string;
  timezone: string;
  enabled: boolean;
  paused: boolean;
}

export function VendorSettlementPanel({
  profile,
  settlements,
  schedule,
  availableKobo,
  pendingKobo,
  todayKobo,
  weekKobo,
  monthKobo,
  settledKobo,
}: {
  profile: VendorPayoutProfileView;
  settlements: VendorSettlementView[];
  schedule: SettlementScheduleView | null;
  availableKobo: number;
  pendingKobo: number;
  todayKobo: number;
  weekKobo: number;
  monthKobo: number;
  settledKobo: number;
}) {
  const [saveState, saveAction, saving] = useActionState(saveVendorPayoutProfileAction, {});
  const [verifyState, verifyAction, verifying] = useActionState(verifyVendorPayoutProfileAction, {});

  return (
    <div className="mt-8 space-y-6">
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Earnings summary">
      <SummaryCard title="Today's earnings" amountKobo={todayKobo} />
      <SummaryCard title="Pending earnings" amountKobo={pendingKobo} note="Active, paid orders not yet released" />
      <SummaryCard title="Available earnings" amountKobo={availableKobo} />
      <SummaryCard title="Total settled" amountKobo={settledKobo} note="Manual payouts already recorded in the ledger" />
      <SummaryCard title="This week" amountKobo={weekKobo} />
      <SummaryCard title="This month" amountKobo={monthKobo} />
    </section>
    <section className="grid gap-6 rounded-2xl border border-kk-line bg-kk-card p-5 shadow-sm lg:grid-cols-2" aria-label="Settlement settings and history">
      <div className="space-y-4">
        <div>
          <h2 className="font-sora text-xl font-bold text-kk-ink">Settlement account</h2>
          <p className="mt-1 text-sm text-kk-cocoa">Private to your vendor account. Real transfers are not enabled.</p>
        </div>
        <div className="rounded-xl bg-kk-sand p-4 text-sm text-kk-ink">
          <p><strong>Status:</strong> {profile.verification_status.replaceAll("_", " ")}</p>
          <p className="mt-1">{profile.bank_name ?? "No bank saved"} {profile.masked_account_number ? `· ${profile.masked_account_number}` : ""}</p>
        </div>
        <form action={saveAction} className="grid gap-3">
          <label className="grid gap-1 text-sm">Bank name<input name="bankName" defaultValue={profile.bank_name ?? ""} required minLength={2} maxLength={100} className="rounded-lg border border-kk-line px-3 py-2" /></label>
          <label className="grid gap-1 text-sm">Account name<input name="accountName" defaultValue={profile.account_name ?? ""} required minLength={2} maxLength={150} className="rounded-lg border border-kk-line px-3 py-2" /></label>
          <label className="grid gap-1 text-sm">10-digit account number<input name="accountNumber" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} autoComplete="off" required className="rounded-lg border border-kk-line px-3 py-2" /></label>
          <button disabled={saving} className="rounded-lg bg-kk-red px-4 py-2 font-semibold text-white disabled:opacity-60">{saving ? "Saving…" : "Save account details"}</button>
          {saveState.error ? <p role="alert" className="text-sm text-red-700">{saveState.error}</p> : null}
          {saveState.message ? <p role="status" className="text-sm text-green-800">{saveState.message}</p> : null}
        </form>
        <form action={verifyAction}>
          <button disabled={verifying} className="rounded-lg border border-kk-line px-4 py-2 text-sm font-semibold disabled:opacity-60">{verifying ? "Checking…" : "Run demo account check"}</button>
          {verifyState.error ? <p role="alert" className="mt-2 text-sm text-red-700">{verifyState.error}</p> : null}
          {verifyState.message ? <p role="status" className="mt-2 text-sm text-green-800">{verifyState.message}</p> : null}
        </form>
        {profile.history.length ? <div className="space-y-2 border-t border-kk-line pt-3"><h3 className="font-semibold">Account history</h3>{profile.history.map((event, index) => <p key={`${event.created_at}-${index}`} className="text-xs text-kk-cocoa">{event.action.replaceAll("_", " ")} · {event.bank_name} · {event.new_account_last4 ? `**** ${event.new_account_last4}` : "account"} · {new Date(event.created_at).toLocaleDateString("en-NG")}</p>)}</div> : null}
      </div>

      <div className="space-y-4">
        <div>
          <h2 className="font-sora text-xl font-bold text-kk-ink">Settlement previews</h2>
          <p className="mt-1 text-sm text-kk-cocoa">{schedule ? `${schedule.enabled ? schedule.paused ? "Paused" : "Daily" : "Disabled"} · ${schedule.scheduled_time.slice(0, 5)} ${schedule.timezone}` : "Schedule unavailable"}. Previews are simulations only; no bank transfer or ledger posting occurs.</p>
        </div>
        {settlements.length ? settlements.map((settlement) => (
          <article key={settlement.settlement_id} className="rounded-xl border border-kk-line p-4">
            <div className="flex items-center justify-between gap-2"><strong className="capitalize">{settlement.status.replaceAll("_", " ")}</strong><strong>{formatNaira(koboOf(settlement.amount_kobo))}</strong></div>
            <span className="mt-1 inline-block rounded-full bg-kk-sand px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-kk-cocoa">Simulation only</span>
            <p className="mt-1 text-xs text-kk-cocoa">Run {settlement.run_date} · scheduled {formatSettlementDateTime(settlement.scheduled_for)} WAT</p>
            {settlement.review_reason ? <p className="mt-1 text-xs text-kk-orange-ink">Review: {settlement.review_reason.replaceAll("_", " ")}</p> : null}
            <p className="mt-1 text-xs text-kk-cocoa">Orders: {settlement.order_codes.join(", ") || "none"}</p>
          </article>
        )) : <p className="rounded-xl bg-kk-sand p-4 text-sm text-kk-cocoa">No settlement previews yet.</p>}
      </div>
    </section>
    </div>
  );
}

function SummaryCard({ title, amountKobo, note }: { title: string; amountKobo: number; note?: string }) {
  return (
    <article className="rounded-xl border border-kk-line bg-kk-card p-4 shadow-sm">
      <h2 className="text-sm font-medium text-kk-cocoa">{title}</h2>
      <p className="mt-1 font-sora text-xl font-bold text-kk-ink">{formatNaira(koboOf(amountKobo))}</p>
      {note ? <p className="mt-1 text-xs text-kk-cocoa">{note}</p> : null}
    </article>
  );
}
