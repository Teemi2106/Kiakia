import { requireFinanceContext } from "@/lib/auth/dal";
import { createCsvStream } from "@/lib/admin/csv";
import { isSameOrigin } from "@/lib/admin/exports";
import { createAdminClient } from "@/lib/supabase/admin";

type SettlementStatus = "scheduled" | "processing" | "succeeded" | "failed" | "reversed" | "under_review";

type SettlementRow = {
  id: string;
  owner_type: "vendor" | "rider";
  owner_id: string;
  run_date: string;
  period_start: string;
  period_end: string;
  amount_kobo: number;
  status: SettlementStatus;
  scheduled_for: string;
  review_reason: string | null;
  simulation_only: true;
  export_offset: number;
};

function isSettlementStatus(value: string): value is SettlementRow["status"] {
  return ["scheduled", "processing", "succeeded", "failed", "reversed", "under_review"].includes(value);
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return new Response("Forbidden.\n", { status: 403 });
  const session = await requireFinanceContext();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new Response("Invalid export request.\n", { status: 400 });
  }
  const filters = {
    from: String(form.get("from") ?? ""),
    to: String(form.get("to") ?? ""),
    status: String(form.get("status") ?? ""),
    owner_type: String(form.get("ownerType") ?? ""),
    owner_id: String(form.get("ownerId") ?? ""),
  };
  const statusFilter: SettlementRow["status"] | undefined = isSettlementStatus(filters.status) ? filters.status : undefined;
  const fromDate = new Date(`${filters.from}T00:00:00Z`);
  const toDate = new Date(`${filters.to}T00:00:00Z`);
  const days = (toDate.getTime() - fromDate.getTime()) / 86_400_000 + 1;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.from) || !/^\d{4}-\d{2}-\d{2}$/.test(filters.to) || Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate.toISOString().slice(0, 10) !== filters.from || toDate.toISOString().slice(0, 10) !== filters.to || !Number.isInteger(days) || days < 1 || days > 92) {
    return new Response("Choose a valid date range of up to 92 days.\n", { status: 400 });
  }
  if (filters.status && !isSettlementStatus(filters.status)) {
    return new Response("Invalid status filter.\n", { status: 400 });
  }
  if (filters.owner_type && !["vendor", "rider"].includes(filters.owner_type)) return new Response("Invalid beneficiary type.\n", { status: 400 });
  if (filters.owner_id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(filters.owner_id)) return new Response("Invalid beneficiary id.\n", { status: 400 });

  const admin = createAdminClient();
  const { data: exportId, error: auditError } = await admin.rpc("admin_log_settlement_export", {
    p_actor_id: session.userId,
    p_filters: filters,
  });
  if (auditError || !exportId) return new Response("Could not record the export; nothing was exported.\n", { status: 500 });

  const body = createCsvStream<SettlementRow, number>({
    header: ["settlement_id", "beneficiary_type", "beneficiary_id", "beneficiary_name", "run_date", "period_start", "period_end", "amount_kobo", "status", "scheduled_for", "review_reason", "order_codes", "simulation_only"],
    chunkSize: 100,
    maxRows: 100_000,
    cursorOf: (row) => row.export_offset,
    fetchPage: async (offset, limit) => {
      let query = admin.from("simulated_settlements").select("id, owner_type, owner_id, run_date, period_start, period_end, amount_kobo, status, scheduled_for, review_reason, simulation_only").gte("run_date", filters.from).lte("run_date", filters.to).order("created_at", { ascending: true }).order("id", { ascending: true });
      if (statusFilter) query = query.eq("status", statusFilter);
      if (filters.owner_type) query = query.eq("owner_type", filters.owner_type as SettlementRow["owner_type"]);
      if (filters.owner_id) query = query.eq("owner_id", filters.owner_id);
      const start = offset ?? 0;
      const { data, error } = await query.range(start, start + limit - 1);
      if (error) throw error;
      const rows = (data ?? []) as Omit<SettlementRow, "export_offset">[];
      return rows.map((row, index) => ({ ...row, export_offset: start + index + 1 }));
    },
    toRows: async (rows) => {
      const settlementIds = rows.map((row) => row.id);
      const vendorIds = [...new Set(rows.filter((row) => row.owner_type === "vendor").map((row) => row.owner_id))];
      const riderIds = [...new Set(rows.filter((row) => row.owner_type === "rider").map((row) => row.owner_id))];
      const [itemsResult, vendorsResult, ridersResult] = await Promise.all([
        admin.from("settlement_items").select("settlement_id, order_id").in("settlement_id", settlementIds),
        vendorIds.length ? admin.from("vendors").select("id, name").in("id", vendorIds) : Promise.resolve({ data: [], error: null }),
        riderIds.length ? admin.from("profiles").select("id, full_name").in("id", riderIds) : Promise.resolve({ data: [], error: null }),
      ]);
      for (const result of [itemsResult, vendorsResult, ridersResult]) if (result.error) throw result.error;
      const orderIds = [...new Set((itemsResult.data ?? []).map((item) => item.order_id))];
      const ordersResult = orderIds.length ? await admin.from("orders").select("id, code").in("id", orderIds) : { data: [], error: null };
      if (ordersResult.error) throw ordersResult.error;
      const names = new Map<string, string>();
      for (const row of vendorsResult.data ?? []) names.set(row.id, row.name);
      for (const row of ridersResult.data ?? []) names.set(row.id, row.full_name ?? "Rider");
      const codes = new Map((ordersResult.data ?? []).map((row) => [row.id, row.code]));
      const codesBySettlement = new Map<string, string[]>();
      for (const item of itemsResult.data ?? []) {
        const code = codes.get(item.order_id);
        if (code) codesBySettlement.set(item.settlement_id, [...(codesBySettlement.get(item.settlement_id) ?? []), code]);
      }
      return rows.map((row) => [row.id, row.owner_type, row.owner_id, names.get(row.owner_id) ?? "", row.run_date, row.period_start, row.period_end, Number(row.amount_kobo), row.status, row.scheduled_for, row.review_reason, (codesBySettlement.get(row.id) ?? []).join("; "), row.simulation_only ? "true" : "false"]);
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="settlement-simulations-${filters.from}-${filters.to}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Export-Id": exportId,
    },
  });
}
