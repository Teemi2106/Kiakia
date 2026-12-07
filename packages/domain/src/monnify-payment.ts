// The Edge Function imports this helper directly, so use a Deno-resolvable
// extension. Keep money.ts copied alongside it in the isolated e2e stack.
import type { Kobo } from "./money.ts";

export type VerifiedMonnifyStatus = "PAID" | "OVERPAID" | "PARTIALLY_PAID";

export interface ValidatedMonnifyPayment {
  transactionReference: string;
  paymentReference: string;
  amountKobo: Kobo;
  paymentStatus: VerifiedMonnifyStatus;
}

/**
 * Validates the security relevant fields returned by Monnify's transaction
 * verification endpoint and converts its Naira amount to exact Kobo.
 * Invalid or mismatched receipts return null so callers fail closed.
 */
export function validateMonnifyPaymentReceipt(
  candidate: unknown,
  expected: { transactionReference?: string; paymentReference?: string } = {},
): ValidatedMonnifyPayment | null {
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return null;

  const payment = candidate as Record<string, unknown>;
  const transactionReference = payment.transactionReference;
  const paymentReference = payment.paymentReference;
  const status = payment.paymentStatus;
  const amountPaid = payment.amountPaid;

  if (typeof transactionReference !== "string" || transactionReference.trim().length === 0) return null;
  if (typeof paymentReference !== "string" || paymentReference.trim().length === 0) return null;
  if (expected.transactionReference !== undefined && transactionReference !== expected.transactionReference) return null;
  if (expected.paymentReference !== undefined && paymentReference !== expected.paymentReference) return null;
  if (payment.currency !== "NGN") return null;
  if (status !== "PAID" && status !== "OVERPAID" && status !== "PARTIALLY_PAID") return null;
  if (typeof amountPaid !== "number" || !Number.isFinite(amountPaid)) return null;

  // Convert the decimal representation directly with integer arithmetic.
  // This rejects fractional kobo and unsafe JS integers without a tolerance
  // window that could accidentally round an invalid provider amount.
  const decimal = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(amountPaid.toString());
  if (!decimal) return null;

  const naira = BigInt(decimal[1]);
  const fractionalKobo = BigInt((decimal[2] ?? "").padEnd(2, "0"));
  const amountKobo = naira * 100n + fractionalKobo;
  if (amountKobo <= 0n || amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) return null;

  return {
    transactionReference,
    paymentReference,
    amountKobo: Number(amountKobo) as Kobo,
    paymentStatus: status,
  };
}
