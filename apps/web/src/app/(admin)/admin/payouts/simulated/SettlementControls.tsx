"use client";

import { useActionState } from "react";
import type { FormState } from "@/lib/admin/action-helpers";
import { createSettlementPreviewAction, pauseDailySettlementScheduleAction, transitionSettlementAction, updateDailySettlementScheduleAction, updateSettlementPolicyAction } from "@/app/actions/admin-settlements";

function Notice({ state }: { state: FormState }) {
  if (state.error) return <p role="alert" className="mt-2 text-sm text-red-700">{state.error}</p>;
  if (state.message) return <p role="status" className="mt-2 text-sm text-green-800">{state.message}</p>;
  return null;
}

export function SettlementPolicyForm({ policy }: { policy: { frequency: string; weekly_day: number; monthly_day: number; scheduled_time: string } }) {
  const [state, action, pending] = useActionState(updateSettlementPolicyAction, {});
  return (
    <form action={action} className="grid gap-3 rounded-xl border border-border bg-surface-raised p-4 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Frequency<select name="frequency" defaultValue={policy.frequency} className="rounded border border-border px-2 py-2"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
      <label className="grid gap-1 text-sm">Weekly day (ISO: 1 Monday - 7 Sunday)<input name="weeklyDay" type="number" min={1} max={7} defaultValue={policy.weekly_day} className="rounded border border-border px-2 py-2" /></label>
      <label className="grid gap-1 text-sm">Monthly day (1-28)<input name="monthlyDay" type="number" min={1} max={28} defaultValue={policy.monthly_day} className="rounded border border-border px-2 py-2" /></label>
      <label className="grid gap-1 text-sm">Time in Africa/Lagos<input name="scheduledTime" type="time" defaultValue={policy.scheduled_time.slice(0, 5)} required className="rounded border border-border px-2 py-2" /></label>
      <div className="sm:col-span-2"><button disabled={pending} className="rounded bg-brand-600 px-4 py-2 font-semibold text-white disabled:opacity-60">{pending ? "Saving…" : "Save preview schedule"}</button><Notice state={state} /></div>
    </form>
  );
}

export function DailySettlementScheduleForm({ ownerType, schedule }: {
  ownerType: "vendor" | "rider";
  schedule: { enabled: boolean; paused: boolean; scheduled_time: string; timezone: string };
}) {
  const [saveState, saveAction, savePending] = useActionState(updateDailySettlementScheduleAction, {});
  const [pauseState, pauseAction, pausePending] = useActionState(pauseDailySettlementScheduleAction, {});
  return (
    <section className="space-y-3 rounded-xl border border-border bg-surface-raised p-4">
      <h3 className="font-semibold capitalize">{ownerType} daily preview</h3>
      <form action={saveAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="ownerType" value={ownerType} />
        <label className="grid gap-1 text-sm">Time ({schedule.timezone})<input name="scheduledTime" type="time" defaultValue={schedule.scheduled_time.slice(0, 5)} required className="rounded border border-border px-2 py-2" /></label>
        <label className="flex items-center gap-2 text-sm"><input name="enabled" type="checkbox" defaultChecked={schedule.enabled} />Enable daily simulation</label>
        <button disabled={savePending} className="rounded bg-brand-600 px-4 py-2 font-semibold text-white disabled:opacity-60">{savePending ? "Saving…" : "Save schedule"}</button>
        <div className="sm:col-span-3"><Notice state={saveState} /></div>
      </form>
      <p className="text-xs text-ink-muted">{schedule.enabled ? schedule.paused ? "Paused" : "Enabled" : "Disabled"}. Every generated record is a preview; no provider call or ledger debit occurs.</p>
      {schedule.enabled && (
        <form action={pauseAction} className="flex items-center gap-3">
          <input type="hidden" name="ownerType" value={ownerType} />
          <input type="hidden" name="paused" value={String(!schedule.paused)} />
          <button disabled={pausePending} className="rounded border border-border px-3 py-2 text-sm font-medium disabled:opacity-60">
            {pausePending ? "Saving…" : schedule.paused ? "Resume schedule" : "Pause schedule"}
          </button>
          <Notice state={pauseState} />
        </form>
      )}
    </section>
  );
}

export function SettlementPreviewForm() {
  const [state, action, pending] = useActionState(createSettlementPreviewAction, {});
  return (
    <form action={action} className="rounded-xl border border-border bg-surface-raised p-4">
      <label className="grid max-w-sm gap-1 text-sm">Run date<input name="runDate" type="date" required className="rounded border border-border px-2 py-2" /></label>
      <button disabled={pending} className="mt-3 rounded bg-brand-600 px-4 py-2 font-semibold text-white disabled:opacity-60">{pending ? "Building…" : "Build simulated preview"}</button>
      <Notice state={state} />
    </form>
  );
}

export function SettlementTransitionForm({ id, status }: { id: string; status: string }) {
  const [state, action, pending] = useActionState(transitionSettlementAction, {});
  const options = status === "scheduled" ? ["processing", "under_review", "failed"]
    : status === "processing" ? ["succeeded", "failed", "under_review"]
    : status === "succeeded" ? ["reversed"]
    : status === "failed" || status === "reversed" ? ["scheduled"]
    : status === "under_review" ? ["scheduled", "failed"] : [];
  if (!options.length) return null;
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
      <input type="hidden" name="settlementId" value={id} />
      <label className="grid gap-1 text-xs">Next simulation status<select name="status" className="rounded border border-border px-2 py-2">{options.map((option) => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}</select></label>
      <label className="grid gap-1 text-xs">Reason (optional)<input name="reason" maxLength={300} className="rounded border border-border px-2 py-2" /></label>
      <button disabled={pending} className="rounded border border-border px-3 py-2 text-sm font-medium disabled:opacity-60">{pending ? "Saving…" : "Update simulation"}</button>
      <Notice state={state} />
    </form>
  );
}
