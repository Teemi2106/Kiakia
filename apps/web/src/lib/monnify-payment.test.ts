import { describe, expect, it } from "vitest";
import { validateMonnifyPaymentReceipt } from "@kiakia/domain";

const receipt = {
  transactionReference: "provider-tx-1",
  paymentReference: "KK-123456",
  amountPaid: 123.45,
  paymentStatus: "PAID",
  currency: "NGN",
};

describe("validateMonnifyPaymentReceipt", () => {
  it("validates provider references, status and currency, then converts Naira exactly to Kobo", () => {
    expect(validateMonnifyPaymentReceipt(receipt, {
      transactionReference: "provider-tx-1",
      paymentReference: "KK-123456",
    })).toEqual({
      transactionReference: "provider-tx-1",
      paymentReference: "KK-123456",
      amountKobo: 12_345,
      paymentStatus: "PAID",
    });
  });

  it.each([
    ["empty receipt", null],
    ["wrong transaction reference", { ...receipt, transactionReference: "other-tx" }],
    ["wrong payment reference", { ...receipt, paymentReference: "KK-OTHER" }],
    ["wrong currency", { ...receipt, currency: "USD" }],
    ["pending status", { ...receipt, paymentStatus: "PENDING" }],
    ["fractional Kobo", { ...receipt, amountPaid: 1.001 }],
    ["unsafe amount", { ...receipt, amountPaid: Number.MAX_SAFE_INTEGER }],
    ["zero amount", { ...receipt, amountPaid: 0 }],
    ["negative amount", { ...receipt, amountPaid: -1 }],
  ])("rejects %s", (_label, candidate) => {
    expect(validateMonnifyPaymentReceipt(candidate, {
      transactionReference: "provider-tx-1",
      paymentReference: "KK-123456",
    })).toBeNull();
  });

  it("accepts a verified overpayment for the SQL refund-to-wallet policy", () => {
    expect(validateMonnifyPaymentReceipt({ ...receipt, paymentStatus: "OVERPAID" })?.paymentStatus).toBe("OVERPAID");
  });

  it("validates a partial provider receipt for observation without implying a settled payment", () => {
    expect(validateMonnifyPaymentReceipt({ ...receipt, paymentStatus: "PARTIALLY_PAID" })?.paymentStatus).toBe("PARTIALLY_PAID");
  });
});
