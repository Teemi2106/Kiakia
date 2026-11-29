import assert from "node:assert/strict";
import test from "node:test";
import { parseResendEvent, parseTermiiEvent, timingSafeEqual } from "./messaging.ts";
import {
  createMessageWebhookHandler,
  MAX_MESSAGE_WEBHOOK_BODY_BYTES,
  MAX_TERMII_EVENTS_PER_REQUEST,
} from "../message-webhooks/handler.ts";

function setup() {
  const calls = {
    verify: 0,
    createStore: 0,
    applied: [] as unknown[],
  };
  const handler = createMessageWebhookHandler({
    resendSecret: "resend-secret",
    termiiToken: "termii-secret",
    verifySvixSignature: async () => {
      calls.verify += 1;
      return true;
    },
    timingSafeEqual,
    parseResendEvent,
    parseTermiiEvent,
    createStore() {
      calls.createStore += 1;
      return {
        async applyProviderEvent(args) {
          calls.applied.push(args);
          return { data: "applied", error: null };
        },
      };
    },
    logger: { error() {} },
  });
  return { handler, calls };
}

test("Termii rejects an invalid token before pulling the request body", async () => {
  const { handler, calls } = setup();
  let pulled = false;
  const request = {
    method: "POST",
    url: "https://functions.test/message-webhooks/termii",
    headers: new Headers({ "x-webhook-token": "wrong-token" }),
    body: { getReader() { pulled = true; throw new Error("body should not be read"); } },
  } as unknown as Request;

  const response = await handler(request);
  assert.equal(response.status, 401);
  assert.equal(pulled, false);
  assert.equal(calls.createStore, 0);
});

test("oversized Resend callbacks stop before signature verification or storage", async () => {
  const { handler, calls } = setup();
  const request = new Request("https://functions.test/message-webhooks/resend", {
    method: "POST",
    body: "x".repeat(MAX_MESSAGE_WEBHOOK_BODY_BYTES + 1),
  });

  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal(calls.verify, 0);
  assert.equal(calls.createStore, 0);
});

test("verified Resend event is applied only after its signed body is parsed", async () => {
  const { handler, calls } = setup();
  const request = new Request("https://functions.test/message-webhooks/resend", {
    method: "POST",
    headers: {
      "svix-id": "msg-123",
      "svix-timestamp": "1800000000",
      "svix-signature": "v1,signature",
    },
    body: JSON.stringify({ type: "email.delivered", data: { email_id: "email-123" } }),
  });

  const response = await handler(request);
  assert.equal(response.status, 200);
  assert.equal(calls.verify, 1);
  assert.equal(calls.createStore, 1);
  assert.deepEqual(calls.applied, [{
    provider: "resend",
    providerMessageId: "email-123",
    outboxId: null,
    event: "delivered",
    detail: null,
  }]);
});

test("Termii batches are capped before any events are applied", async () => {
  const { handler, calls } = setup();
  const events = Array.from({ length: MAX_TERMII_EVENTS_PER_REQUEST + 1 }, (_, index) => ({
    message_id: `message-${index}`,
    status: "Delivered",
  }));
  const request = new Request("https://functions.test/message-webhooks/termii", {
    method: "POST",
    headers: { "x-webhook-token": "termii-secret" },
    body: JSON.stringify(events),
  });

  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal(calls.createStore, 0);
  assert.equal(calls.applied.length, 0);
});

test("unknown paths and methods do not read a body or create a privileged store", async () => {
  const { handler, calls } = setup();
  let pulled = false;
  const unknown = {
    method: "POST",
    url: "https://functions.test/message-webhooks/other",
    headers: new Headers(),
    body: { getReader() { pulled = true; throw new Error("body should not be read"); } },
  } as unknown as Request;
  const get = new Request("https://functions.test/message-webhooks/resend", { method: "GET" });

  assert.equal((await handler(unknown)).status, 404);
  assert.equal((await handler(get)).status, 405);
  assert.equal(pulled, false);
  assert.equal(calls.createStore, 0);
});
