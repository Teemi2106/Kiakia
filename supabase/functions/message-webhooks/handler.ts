import { readBoundedTextBody } from "../_shared/internal-http.ts";
import type { ParsedResendEvent, ParsedTermiiEvent, ProviderEvent } from "../_shared/messaging.ts";

export const MAX_MESSAGE_WEBHOOK_BODY_BYTES = 256 * 1024;
export const MAX_TERMII_EVENTS_PER_REQUEST = 100;

type Provider = "resend" | "termii";

export interface MessageWebhookStore {
  applyProviderEvent(args: {
    provider: Provider;
    providerMessageId: string | null;
    outboxId: string | null;
    event: ProviderEvent;
    detail: string | null;
  }): Promise<{ data: unknown; error: { code?: string } | null }>;
}

export interface MessageWebhookDependencies {
  resendSecret: string;
  termiiToken: string;
  verifySvixSignature(args: {
    secret: string;
    id: string | null;
    timestamp: string | null;
    signature: string | null;
    rawBody: string;
  }): Promise<boolean>;
  timingSafeEqual(a: string, b: string): boolean;
  parseResendEvent(payload: unknown): ParsedResendEvent;
  parseTermiiEvent(payload: unknown): ParsedTermiiEvent;
  createStore(): MessageWebhookStore;
  logger?: Pick<Console, "error">;
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function createMessageWebhookHandler(dependencies: MessageWebhookDependencies) {
  const logger = dependencies.logger ?? console;

  return async function handleMessageWebhook(request: Request): Promise<Response> {
    if (request.method !== "POST") return errorResponse("method not allowed", 405);

    const url = new URL(request.url);
    const route = url.pathname.replace(/\/+$/, "").split("/").pop();
    if (route !== "resend" && route !== "termii") return errorResponse("not found", 404);

    if (route === "resend") {
      const body = await readBoundedTextBody(request, MAX_MESSAGE_WEBHOOK_BODY_BYTES);
      if (!body.ok) return errorResponse(body.error, body.status);

      const validSignature = await dependencies.verifySvixSignature({
        secret: dependencies.resendSecret,
        id: request.headers.get("svix-id"),
        timestamp: request.headers.get("svix-timestamp"),
        signature: request.headers.get("svix-signature"),
        rawBody: body.text,
      });
      if (!validSignature) return errorResponse("invalid signature", 401);

      let payload: unknown;
      try {
        payload = JSON.parse(body.text) as unknown;
      } catch {
        return errorResponse("invalid JSON", 400);
      }

      let event: ParsedResendEvent;
      try {
        event = dependencies.parseResendEvent(payload);
      } catch {
        return errorResponse("invalid event", 400);
      }
      if (!event.event) return Response.json({ ok: true, ignored: true });

      let result: { data: unknown; error: { code?: string } | null };
      try {
        result = await dependencies.createStore().applyProviderEvent({
          provider: "resend",
          providerMessageId: event.providerMessageId,
          outboxId: event.outboxId,
          event: event.event,
          detail: event.detail,
        });
      } catch {
        logger.error("message-webhooks: resend event request failed");
        return errorResponse("processing failed", 500);
      }
      if (result.error) {
        logger.error("message-webhooks: resend event failed", result.error.code);
        return errorResponse("processing failed", 500);
      }
      if (result.data === "not_found" && event.outboxId) {
        return Response.json({ ok: false, status: "not_found" }, { status: 404 });
      }
      return Response.json({ ok: true, status: result.data });
    }

    if (!dependencies.termiiToken || !dependencies.timingSafeEqual(
      url.searchParams.get("token") ?? request.headers.get("x-webhook-token") ?? "",
      dependencies.termiiToken,
    )) {
      return errorResponse("unauthorized", 401);
    }

    const body = await readBoundedTextBody(request, MAX_MESSAGE_WEBHOOK_BODY_BYTES);
    if (!body.ok) return errorResponse(body.error, body.status);

    let payload: unknown;
    try {
      payload = JSON.parse(body.text) as unknown;
    } catch {
      return errorResponse("invalid JSON", 400);
    }
    const items = Array.isArray(payload) ? payload : [payload];
    if (items.length > MAX_TERMII_EVENTS_PER_REQUEST) return errorResponse("too many events", 413);

    const parsedEvents: ParsedTermiiEvent[] = [];
    try {
      for (const item of items) parsedEvents.push(dependencies.parseTermiiEvent(item));
    } catch {
      return errorResponse("invalid event", 400);
    }

    const applicable = parsedEvents.filter((event) => event.event && event.providerMessageId);
    if (applicable.length === 0) return Response.json({ ok: true, applied: 0 });

    const store = dependencies.createStore();
    let applied = 0;
    for (const event of applicable) {
      let result: { data: unknown; error: { code?: string } | null };
      try {
        result = await store.applyProviderEvent({
          provider: "termii",
          providerMessageId: event.providerMessageId,
          outboxId: null,
          event: event.event!,
          detail: event.detail,
        });
      } catch {
        logger.error("message-webhooks: termii event request failed");
        return errorResponse("processing failed", 500);
      }
      if (result.error) {
        logger.error("message-webhooks: termii event failed", result.error.code);
        return errorResponse("processing failed", 500);
      }
      if (result.data === "applied") applied += 1;
    }

    return Response.json({ ok: true, applied });
  };
}
