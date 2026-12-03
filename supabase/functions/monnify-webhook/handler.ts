import type { TransactionStatusResult } from "./monnify.ts";
import { validateMonnifyPaymentReceipt } from "../../../packages/domain/src/monnify-payment.ts";

type CaptureResult = { error: unknown | null };
type PaymentMethod = "card" | "bank_transfer" | "ussd" | null;

export interface MonnifyWebhookStore {
  findWalletTopup(reference: string): Promise<{ reference: string } | null>;
  findOrder(code: string): Promise<{ id: string } | null>;
  captureWalletTopup(args: {
    p_reference: string;
    p_provider_ref: string;
    p_amount_kobo: number;
    p_raw: TransactionStatusResult;
  }): Promise<CaptureResult>;
  capturePayment(args: {
    p_order_id: string;
    p_provider: "monnify";
    p_provider_ref: string;
    p_amount_kobo: number;
    p_raw: TransactionStatusResult;
    p_idempotency_key: string;
    p_channel: PaymentMethod;
  }): Promise<CaptureResult>;
}

export interface MonnifyWebhookDependencies {
  verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean>;
  verifyTransaction(reference: string): Promise<TransactionStatusResult>;
  createStore(): MonnifyWebhookStore;
  mapPaymentMethod(method: string | null): PaymentMethod;
  logger?: Pick<Console, "error">;
}

interface MonnifyWebhookPayload {
  eventType?: string;
  eventData?: { transactionReference?: string };
}

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

async function readWebhookBody(request: Request): Promise<string | null> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
    await request.body?.cancel();
    return null;
  }

  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    totalBytes += value.byteLength;
    if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function createMonnifyWebhookHandler(dependencies: MonnifyWebhookDependencies) {
  const logger = dependencies.logger ?? console;

  return async function handleMonnifyWebhook(request: Request): Promise<Response> {
    const rawBody = await readWebhookBody(request);
    if (rawBody === null) {
      return Response.json({ error: "request body too large" }, { status: 413 });
    }
    const signature = request.headers.get("monnify-signature");

    if (!(await dependencies.verifyWebhookSignature(rawBody, signature))) {
      return Response.json({ error: "invalid signature" }, { status: 401 });
    }

    let payload: MonnifyWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as MonnifyWebhookPayload;
    } catch {
      return Response.json({ error: "invalid JSON" }, { status: 400 });
    }

    if (payload.eventType !== "SUCCESSFUL_TRANSACTION") return Response.json({ ok: true });

    const transactionReference = payload.eventData?.transactionReference;
    if (!transactionReference) {
      return Response.json({ error: "missing transactionReference" }, { status: 400 });
    }

    let verified: TransactionStatusResult;
    try {
      verified = await dependencies.verifyTransaction(transactionReference);
    } catch {
      logger.error("Monnify webhook: provider transaction verification failed", transactionReference);
      return Response.json({ error: "transaction verification unavailable" }, { status: 502 });
    }
    if (verified.paymentStatus !== "PAID" && verified.paymentStatus !== "OVERPAID" && verified.paymentStatus !== "PARTIALLY_PAID") {
      return Response.json({ ok: true });
    }

    const receipt = validateMonnifyPaymentReceipt(verified, { transactionReference });
    if (!receipt) {
      logger.error("Monnify webhook: invalid verified payment receipt", transactionReference);
      return Response.json({ error: "invalid verified payment receipt" }, { status: 422 });
    }

    const store = dependencies.createStore();
    const topup = await store.findWalletTopup(verified.paymentReference);

    if (topup) {
      // A partial top-up is still open at the provider. Waiting for its final
      // status avoids crediting an installment that may later be included in
      // a larger cumulative amount.
      if (receipt.paymentStatus === "PARTIALLY_PAID") return Response.json({ ok: true });

      const { error } = await store.captureWalletTopup({
        p_reference: topup.reference,
        p_provider_ref: verified.transactionReference,
        p_amount_kobo: receipt.amountKobo,
        p_raw: verified,
      });

      if (error) {
        logger.error("Monnify webhook: capture_wallet_topup failed", error);
        return Response.json({ error: "wallet top-up capture failed" }, { status: 500 });
      }
      return Response.json({ ok: true });
    }

    const order = await store.findOrder(verified.paymentReference);
    if (!order) {
      logger.error("Monnify webhook: no order found for payment reference", verified.paymentReference);
      return Response.json({ error: "order not found" }, { status: 404 });
    }

    const { error } = await store.capturePayment({
      p_order_id: order.id,
      p_provider: "monnify",
      p_provider_ref: receipt.transactionReference,
      p_amount_kobo: receipt.amountKobo,
      p_raw: verified,
      p_idempotency_key: receipt.paymentReference,
      p_channel: dependencies.mapPaymentMethod(verified.paymentMethod),
    });

    if (error) {
      logger.error("Monnify webhook: capture_payment failed", error);
      return Response.json({ error: "capture failed" }, { status: 500 });
    }

    return Response.json({ ok: true });
  };
}
