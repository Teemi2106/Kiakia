"use server";

import { revalidatePath } from "next/cache";
import { requireVendorContext } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { field, type FormState } from "@/lib/admin/action-helpers";

export async function saveVendorPayoutProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireVendorContext();
  const bankName = field(formData, "bankName")?.trim();
  const accountName = field(formData, "accountName")?.trim();
  const accountNumber = field(formData, "accountNumber")?.trim();
  if (!bankName || bankName.length < 2 || !accountName || accountName.length < 2 || !/^\d{10}$/.test(accountNumber ?? "")) {
    return { error: "Enter a bank name, account name and a 10-digit account number." };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_vendor_payout_profile", {
    p_bank_name: bankName,
    p_account_name: accountName,
    p_account_number: accountNumber!,
  });
  if (error) return { error: "Could not save payout details. Check the fields and try again." };
  revalidatePath("/dashboard/earnings");
  return { success: true, message: "Saved. A demo account check is required before a simulated settlement can be scheduled." };
}

export async function verifyVendorPayoutProfileAction(_prev: FormState, _formData: FormData): Promise<FormState> {
  await requireVendorContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("simulate_my_payout_account_verification", { p_owner_type: "vendor" });
  if (error) return { error: "Save complete bank details first, then try the demo check again." };
  revalidatePath("/dashboard/earnings");
  return { success: true, message: "Demo check complete. No bank or payment service was contacted." };
}
