import assert from "node:assert/strict";
import test from "node:test";
import { isServiceRoleRequest, readBoundedTextBody, readServiceRoleJsonBody } from "./internal-http.ts";

const SERVICE_KEY = "test-service-role-secret";

test("service-only JSON rejects a signed-in user before reading its body", async () => {
  let pulled = false;
  const request = {
    method: "POST",
    url: "https://functions.test/dispatch-push",
    headers: new Headers({ authorization: "Bearer signed-in-user-jwt" }),
    body: { getReader() { pulled = true; throw new Error("body should not be read"); } },
  } as unknown as Request;

  const result = await readServiceRoleJsonBody(request, SERVICE_KEY, 1024);
  assert.deepEqual(result, { ok: false, status: 401, error: "unauthorized" });
  assert.equal(pulled, false);
});

test("service-only JSON accepts only the exact service-role bearer", async () => {
  const accepted = new Request("https://functions.test/web-push", {
    method: "POST",
    headers: { authorization: `Bearer ${SERVICE_KEY}` },
    body: JSON.stringify({ notification_id: "a6b07aab-0a2f-4d55-9ae7-27b3bddeecdf" }),
  });
  const rejected = new Request("https://functions.test/web-push", {
    method: "POST",
    headers: { authorization: "Bearer sb_publishable_public-key" },
    body: "{}",
  });

  assert.equal(isServiceRoleRequest(accepted, SERVICE_KEY), true);
  assert.equal(isServiceRoleRequest(rejected, SERVICE_KEY), false);
  assert.equal(isServiceRoleRequest(accepted, ""), false);
  assert.deepEqual(await readServiceRoleJsonBody(accepted, SERVICE_KEY, 1024), {
    ok: true,
    value: { notification_id: "a6b07aab-0a2f-4d55-9ae7-27b3bddeecdf" },
  });
});

test("bounded body rejects oversized Content-Length before reading", async () => {
  let pulled = false;
  const request = {
    headers: new Headers({ "content-length": "1025" }),
    body: { getReader() { pulled = true; throw new Error("body should not be read"); } },
  } as unknown as Request;

  assert.deepEqual(await readBoundedTextBody(request, 1024), {
    ok: false,
    status: 413,
    error: "request body too large",
  });
  assert.equal(pulled, false);
});

test("bounded body rejects streamed bytes beyond the limit and malformed JSON", async () => {
  const oversized = new Request("https://functions.test/webhook", {
    method: "POST",
    body: "x".repeat(1025),
  });
  const malformed = new Request("https://functions.test/internal", {
    method: "POST",
    headers: { authorization: `Bearer ${SERVICE_KEY}` },
    body: "{not-json",
  });

  assert.equal((await readBoundedTextBody(oversized, 1024)).ok, false);
  assert.deepEqual(await readServiceRoleJsonBody(malformed, SERVICE_KEY, 1024), {
    ok: false,
    status: 400,
    error: "invalid JSON",
  });
});
