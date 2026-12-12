"use server";

import { getOptionalSession } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";

export async function submitSuggestion(message: string): Promise<{ ok: boolean; error?: string }> {
  const text = typeof message === "string" ? message.trim() : "";
  if (text.length < 10 || text.length > 2000) return { ok: false, error: "Please write between 10 and 2,000 characters." };
  try {
    if (!(await getOptionalSession())) return { ok: false, error: "Please sign in to send a suggestion." };
    const supabase = await createClient();
    const { error } = await supabase.rpc("submit_customer_suggestion", { p_message: text });
    if (error) return { ok: false, error: error.message.includes("rate limit") ? "You have sent several suggestions. Please try again later." : "We couldn't send your suggestion. Please try again." };
    return { ok: true };
  } catch {
    return { ok: false, error: "We couldn't send your suggestion. Please try again." };
  }
}
