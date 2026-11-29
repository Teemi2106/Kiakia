// Monnify's server-to-server payment notification. This stays in a Supabase
// Edge Function so it remains reachable independently of Next.js deploys.
// See handler.ts for the signature, verification, currency, and capture rules.

import { createClient } from "@supabase/supabase-js";
import { createMonnifyWebhookHandler, type MonnifyWebhookStore } from "./handler.ts";
import { mapMonnifyPaymentMethod, verifyTransaction, verifyWebhookSignature } from "./monnify.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function createStore(): MonnifyWebhookStore {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  return {
    async findWalletTopup(reference) {
      const { data } = await supabase
        .from("wallet_topups")
        .select("reference")
        .eq("reference", reference)
        .maybeSingle();
      return data;
    },
    async findOrder(code) {
      const { data } = await supabase.from("orders").select("id").eq("code", code).maybeSingle();
      return data;
    },
    captureWalletTopup(args) {
      return supabase.rpc("capture_wallet_topup", args);
    },
    capturePayment(args) {
      return supabase.rpc("capture_payment", args);
    },
  };
}

Deno.serve(
  createMonnifyWebhookHandler({
    verifyWebhookSignature,
    verifyTransaction,
    createStore,
    mapPaymentMethod: mapMonnifyPaymentMethod,
  }),
);
