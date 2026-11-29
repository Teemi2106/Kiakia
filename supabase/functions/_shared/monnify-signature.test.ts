import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyMonnifyWebhookSignature } from "./monnify-signature.ts";

async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("allows a missing signature only for Monnify's exact sandbox host", async () => {
  assert.equal(await verifyMonnifyWebhookSignature("{}", null, "secret", "https://sandbox.monnify.com"), true);
  assert.equal(await verifyMonnifyWebhookSignature("{}", null, "secret", "https://api.monnify.com"), false);
  assert.equal(await verifyMonnifyWebhookSignature("{}", null, "secret", "https://sandbox.monnify.com.attacker.test"), false);
  assert.equal(await verifyMonnifyWebhookSignature("{}", null, "secret", "not a URL"), false);
});

test("requires and validates a signature outside the unsigned sandbox case", async () => {
  const body = '{"eventType":"SUCCESSFUL_TRANSACTION"}';
  const signature = await sign("secret", body);

  assert.equal(await verifyMonnifyWebhookSignature(body, signature, "secret", "https://sandbox.monnify.com"), true);
  assert.equal(await verifyMonnifyWebhookSignature(body, null, "secret", "https://api.monnify.com"), false);
  assert.equal(await verifyMonnifyWebhookSignature(body, "bad", "secret", "https://sandbox.monnify.com"), false);
  assert.equal(await verifyMonnifyWebhookSignature(body, signature, "", "https://api.monnify.com"), false);
});
