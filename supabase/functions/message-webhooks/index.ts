// Provider callbacks for the messaging pipeline. Public access is intentional:
// Resend Svix signatures and the Termii shared token are verified in handler.ts
// before any privileged client is created or provider event is applied.

import { createClient } from "@supabase/supabase-js";
import {
  parseResendEvent,
  parseTermiiEvent,
  timingSafeEqual,
  verifySvixSignature,
} from "../_shared/messaging.ts";
import { createMessageWebhookHandler } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(
  createMessageWebhookHandler({
    resendSecret: Deno.env.get("RESEND_WEBHOOK_SECRET") ?? "",
    termiiToken: Deno.env.get("TERMII_WEBHOOK_TOKEN") ?? "",
    verifySvixSignature,
    timingSafeEqual,
    parseResendEvent,
    parseTermiiEvent,
    createStore() {
      const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      return {
        applyProviderEvent(args) {
          return supabase.rpc("message_apply_provider_event", {
            p_provider: args.provider,
            p_provider_message_id: args.providerMessageId,
            p_outbox_id: args.outboxId,
            p_event: args.event,
            p_detail: args.detail,
          });
        },
      };
    },
  }),
);
