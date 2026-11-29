/**
 * Verifies Monnify's production HMAC signature. Monnify sandbox callbacks do
 * not include the signature header, so an absent header is allowed only when
 * the configured API host is exactly the official sandbox host. The webhook
 * handler still verifies the transaction directly with Monnify before crediting.
 */
export async function verifyMonnifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  baseUrl: string,
): Promise<boolean> {
  if (!signatureHeader) {
    try {
      return new URL(baseUrl).hostname === "sandbox.monnify.com";
    } catch {
      return false;
    }
  }
  if (!secret) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expected = Array.from(new Uint8Array(signatureBuffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  if (expected.length !== signatureHeader.length) return false;

  // Constant-time compare to avoid disclosing how many leading bytes matched.
  let diff = 0;
  for (let index = 0; index < expected.length; index++) {
    diff |= expected.charCodeAt(index) ^ signatureHeader.charCodeAt(index);
  }
  return diff === 0;
}
