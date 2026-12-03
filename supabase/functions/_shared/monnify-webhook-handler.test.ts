import assert from "node:assert/strict";
import test from "node:test";
import { createMonnifyWebhookHandler } from "../monnify-webhook/handler.ts";

const webhookPayload = {
  eventType: "SUCCESSFUL_TRANSACTION",
  eventData: { transactionReference: "provider-transaction-1" },
};

function verified(overrides: Record<string, unknown> = {}) {
  return {
    transactionReference: "provider-transaction-1",
    paymentReference: "ORDER-123",
    amountPaid: 123.45,
    paymentStatus: "PAID",
    paidOn: null,
    currency: "NGN",
    paymentMethod: "CARD",
    ...overrides,
  };
}

function setup(options: {
  signatureValid?: boolean;
  transaction?: ReturnType<typeof verified>;
  verificationError?: boolean;
  walletTopup?: { reference: string } | null;
  order?: { id: string } | null;
} = {}) {
  const calls = {
    verifySignature: [] as unknown[][],
    verifyTransaction: [] as string[],
    createStore: 0,
    walletLookups: [] as string[],
    orderLookups: [] as string[],
    walletCaptures: [] as unknown[],
    paymentCaptures: [] as unknown[],
  };
  const store = {
    findWalletTopup: async (reference: string) => {
      calls.walletLookups.push(reference);
      return options.walletTopup ?? null;
    },
    findOrder: async (code: string) => {
      calls.orderLookups.push(code);
      return "order" in options ? options.order ?? null : { id: "order-row-1" };
    },
    captureWalletTopup: async (args: unknown) => {
      calls.walletCaptures.push(args);
      return { error: null };
    },
    capturePayment: async (args: unknown) => {
      calls.paymentCaptures.push(args);
      return { error: null };
    },
  };
  const handler = createMonnifyWebhookHandler({
    verifyWebhookSignature: async (...args) => {
      calls.verifySignature.push(args);
      return options.signatureValid ?? true;
    },
    verifyTransaction: async (reference) => {
      calls.verifyTransaction.push(reference);
      if (options.verificationError) throw new Error("provider unavailable");
      return verified(options.transaction) as never;
    },
    createStore: () => {
      calls.createStore += 1;
      return store;
    },
    mapPaymentMethod: (method) => (method === "CARD" ? "card" : null),
    logger: { error() {} },
  });
  return { handler, calls };
}

function request(body = JSON.stringify(webhookPayload), signature: string | null = "valid-signature") {
  return new Request("https://edge.test/monnify-webhook", {
    method: "POST",
    headers: signature === null ? {} : { "monnify-signature": signature },
    body,
  });
}

test("invalid signatures stop before verification or database access", async () => {
  const { handler, calls } = setup({ signatureValid: false });
  const rawBody = `${JSON.stringify(webhookPayload)}  `;
  const response = await handler(request(rawBody));

  assert.equal(response.status, 401);
  assert.deepEqual(calls.verifySignature[0], [rawBody, "valid-signature"]);
  assert.equal(calls.verifyTransaction.length, 0);
  assert.equal(calls.createStore, 0);
});

test("oversized webhook bodies are rejected before signature verification or provider access", async () => {
  const { handler, calls } = setup();
  const oversized = "x".repeat(256 * 1024 + 1);
  const response = await handler(request(oversized));

  assert.equal(response.status, 413);
  assert.equal(calls.verifySignature.length, 0);
  assert.equal(calls.verifyTransaction.length, 0);
  assert.equal(calls.createStore, 0);
});

test("signed malformed JSON is rejected before provider or database access", async () => {
  const { handler, calls } = setup();
  const response = await handler(request("{bad json"));
  assert.equal(response.status, 400);
  assert.equal(calls.verifyTransaction.length, 0);
  assert.equal(calls.createStore, 0);
});

test("wrong currency and invalid or fractional-kobo amounts stop before database access", async (t) => {
  const cases = [
    { label: "foreign currency", overrides: { currency: "USD" } },
    { label: "zero", overrides: { amountPaid: 0 } },
    { label: "negative", overrides: { amountPaid: -1 } },
    { label: "non-finite", overrides: { amountPaid: Number.NaN } },
    { label: "fractional kobo", overrides: { amountPaid: 1.001 } },
    { label: "unsafe integer", overrides: { amountPaid: Number.MAX_SAFE_INTEGER } },
    { label: "empty transaction reference", overrides: { transactionReference: "" } },
    { label: "empty payment reference", overrides: { paymentReference: "" } },
  ];

  for (const { label, overrides } of cases) {
    await t.test(label, async () => {
      const { handler, calls } = setup({ transaction: verified(overrides) });
      const response = await handler(request());
      assert.equal(response.status, 422);
      assert.equal(calls.verifyTransaction.length, 1);
      assert.equal(calls.createStore, 0);
    });
  }
});

test("a provider response for a different transaction reference is rejected", async () => {
  const { handler, calls } = setup({ transaction: verified({ transactionReference: "some-other-transaction" }) });
  const response = await handler(request());

  assert.equal(response.status, 422);
  assert.equal(calls.createStore, 0);
  assert.equal(calls.paymentCaptures.length, 0);
});

test("order capture uses the provider-verified amount, NGN kobo, and the idempotency key", async () => {
  const { handler, calls } = setup();
  const untrustedPayload = JSON.stringify({
    ...webhookPayload,
    eventData: { ...webhookPayload.eventData, amountPaid: 1, currency: "USD", paymentStatus: "PAID" },
  });
  const response = await handler(request(untrustedPayload));

  assert.equal(response.status, 200);
  assert.deepEqual(calls.verifyTransaction, ["provider-transaction-1"]);
  assert.deepEqual(calls.walletLookups, ["ORDER-123"]);
  assert.deepEqual(calls.orderLookups, ["ORDER-123"]);
  assert.equal(calls.paymentCaptures.length, 1);
  assert.deepEqual(calls.paymentCaptures[0], {
    p_order_id: "order-row-1",
    p_provider: "monnify",
    p_provider_ref: "provider-transaction-1",
    p_amount_kobo: 12345,
    p_raw: verified(),
    p_idempotency_key: "ORDER-123",
    p_channel: "card",
  });
});

test("wallet top-ups use the same verified amount and reject neither valid payment route", async () => {
  const { handler, calls } = setup({ walletTopup: { reference: "WALLET-123" } });
  const response = await handler(request());

  assert.equal(response.status, 200);
  assert.equal(calls.walletCaptures.length, 1);
  assert.deepEqual(calls.walletCaptures[0], {
    p_reference: "WALLET-123",
    p_provider_ref: "provider-transaction-1",
    p_amount_kobo: 12345,
    p_raw: verified(),
  });
  assert.equal(calls.orderLookups.length, 0);
});

test("non-success events and unpaid transactions do not reach the database", async (t) => {
  await t.test("other event type", async () => {
    const { handler, calls } = setup();
    const response = await handler(request(JSON.stringify({ eventType: "FAILED_TRANSACTION" })));
    assert.equal(response.status, 200);
    assert.equal(calls.verifyTransaction.length, 0);
    assert.equal(calls.createStore, 0);
  });

  await t.test("pending provider status", async () => {
    const { handler, calls } = setup({ transaction: verified({ paymentStatus: "PENDING" }) });
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal(calls.createStore, 0);
  });

  await t.test("partial provider payment is recorded for order reconciliation, not captured as settled", async () => {
    const { handler, calls } = setup({ transaction: verified({ paymentStatus: "PARTIALLY_PAID", amountPaid: 12.34 }) });
    const response = await handler(request());

    assert.equal(response.status, 200);
    assert.equal(calls.paymentCaptures.length, 1);
    assert.deepEqual(calls.paymentCaptures[0], {
      p_order_id: "order-row-1",
      p_provider: "monnify",
      p_provider_ref: "provider-transaction-1",
      p_amount_kobo: 1234,
      p_raw: verified({ paymentStatus: "PARTIALLY_PAID", amountPaid: 12.34 }),
      p_idempotency_key: "ORDER-123",
      p_channel: "card",
    });
  });
});

test("unknown payment references return not found without capturing", async () => {
  const { handler, calls } = setup({ order: null });
  const response = await handler(request());
  assert.equal(response.status, 404);
  assert.equal(calls.paymentCaptures.length, 0);
});

test("provider verification failures return a retryable error without database access", async () => {
  const { handler, calls } = setup({ verificationError: true });
  const response = await handler(request());

  assert.equal(response.status, 502);
  assert.equal(calls.createStore, 0);
  assert.equal(calls.paymentCaptures.length, 0);
});
