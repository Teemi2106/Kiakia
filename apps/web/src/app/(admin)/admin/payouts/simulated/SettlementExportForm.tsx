export function SettlementExportForm({
  from,
  to,
  status,
  ownerType,
}: {
  from: string;
  to: string;
  status: string;
  ownerType: string;
}) {
  return (
    <form action="/admin/payouts/simulated/export" method="post" className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-surface-raised p-3">
      <label className="grid gap-1 text-xs">Export from<input type="date" name="from" defaultValue={from} required className="rounded border border-border px-2 py-2" /></label>
      <label className="grid gap-1 text-xs">Export to<input type="date" name="to" defaultValue={to} required className="rounded border border-border px-2 py-2" /></label>
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="ownerType" value={ownerType} />
      <button className="rounded border border-border px-3 py-2 text-sm font-medium">Download CSV</button>
    </form>
  );
}
