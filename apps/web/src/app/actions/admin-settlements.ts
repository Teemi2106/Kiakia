"use server";

import { revalidatePath } from "next/cache";
import { requireFinanceContext } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { field, rpcFailureMessage, type FormState } from "@/lib/admin/action-helpers";

const PAGE = "/admin/payouts/simulated";

export async function updateSettlementPolicyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireFinanceContext();
  const frequency = field(formData, "frequency");
  const weeklyDay = Number(field(formData, "weeklyDay"));
  const monthlyDay = Number(field(formData, "monthlyDay"));
  const scheduledTime = field(formData, "scheduledTime");
  if (!frequency || !["daily", "weekly", "monthly"].includes(frequency) || !Number.isInteger(weeklyDay) || weeklyDay < 1 || weeklyDay > 7 || !Number.isInteger(monthlyDay) || monthlyDay < 1 || monthlyDay > 28 || !/^\d{2}:\d{2}$/.test(scheduledTime ?? "")) {
    return { error: "Choose a valid frequency, day and time." };
  }
  const { error } = await createAdminClient().rpc("admin_update_settlement_policy", {
    p_frequency: frequency as "daily" | "weekly" | "monthly",
    p_weekly_day: weeklyDay,
    p_monthly_day: monthlyDay,
    p_scheduled_time: scheduledTime!,
    p_actor_id: session.userId,
  });
  if (error) return { error: rpcFailureMessage(error) };
  revalidatePath(PAGE);
  return { success: true, message: "Simulation schedule saved. No settlement job was enabled." };
}

export async function updateDailySettlementScheduleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireFinanceContext();
  const ownerType = field(formData, "ownerType");
  const scheduledTime = field(formData, "scheduledTime");
  if (!ownerType || !["vendor", "rider"].includes(ownerType) || !/^\d{2}:\d{2}$/.test(scheduledTime ?? "")) {
    return { error: "Choose a beneficiary type and valid Lagos time." };
  }
  const { error } = await createAdminClient().rpc("admin_update_settlement_schedule", {
    p_owner_type: ownerType as "vendor" | "rider",
    p_enabled: formData.has("enabled"),
    p_scheduled_time: scheduledTime!,
    p_actor_id: session.userId,
  });
  if (error) return { error: rpcFailureMessage(error) };
  revalidatePath(PAGE);
  return { success: true, message: "Daily simulation schedule saved. The worker creates previews only." };
}

export async function pauseDailySettlementScheduleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireFinanceContext();
  const ownerType = field(formData, "ownerType");
  const paused = field(formData, "paused") === "true";
  if (!ownerType || !["vendor", "rider"].includes(ownerType)) return { error: "Choose a valid beneficiary type." };
  const { error } = await createAdminClient().rpc("admin_pause_settlement_schedule", {
    p_owner_type: ownerType as "vendor" | "rider",
    p_paused: paused,
    p_actor_id: session.userId,
  });
  if (error) return { error: rpcFailureMessage(error) };
  revalidatePath(PAGE);
  return { success: true, message: paused ? "Schedule paused. Existing preview records remain in history." : "Schedule resumed. Only simulated previews are enabled." };
}

export async function createSettlementPreviewAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireFinanceContext();
  const runDate = field(formData, "runDate");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate ?? "")) return { error: "Choose a valid run date." };
  const { data, error } = await createAdminClient().rpc("admin_create_simulated_settlements", {
    p_run_date: runDate!,
    p_actor_id: session.userId,
  });
  if (error) return { error: rpcFailureMessage(error) };
  revalidatePath(PAGE);
  const result = (data ?? {}) as { created?: number; under_review?: number; simulated_only?: boolean };
  return { success: true, message: `Created ${result.created ?? 0} preview(s); ${result.under_review ?? 0} need review. Simulation only.` };
}

export async function transitionSettlementAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireFinanceContext();
  const settlementId = field(formData, "settlementId");
  const status = field(formData, "status");
  const reason = field(formData, "reason")?.trim() ?? "";
  if (!settlementId || !status || !["scheduled", "processing", "succeeded", "failed", "reversed", "under_review"].includes(status)) {
    return { error: "Choose a valid settlement and status." };
  }
  const { error } = await createAdminClient().rpc("admin_transition_simulated_settlement", {
    p_settlement_id: settlementId,
    p_to_status: status as "scheduled" | "processing" | "succeeded" | "failed" | "reversed" | "under_review",
    p_reason: reason || null,
    p_actor_id: session.userId,
  });
  if (error) return { error: rpcFailureMessage(error) };
  revalidatePath(PAGE);
  return { success: true, message: `Simulation status changed to ${status.replaceAll("_", " ")}. No ledger entry was created.` };
}
