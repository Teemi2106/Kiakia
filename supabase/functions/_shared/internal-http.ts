import { timingSafeEqual } from "./messaging.ts";

export type BoundedTextBody =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 413; error: string };

export async function readBoundedTextBody(request: Request, maxBytes: number): Promise<BoundedTextBody> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes must be a non-negative safe integer");
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    return { ok: false, status: 413, error: "request body too large" };
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: true, text: "" };

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The body is already being rejected; cancellation is best effort.
        }
        return { ok: false, status: 413, error: "request body too large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "could not read request body" };
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(bytes) };
}

export function isServiceRoleRequest(request: Request, serviceRoleKey: string): boolean {
  if (!serviceRoleKey) return false;
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  return match !== null && timingSafeEqual(match[1], serviceRoleKey);
}

export type ServiceRoleJsonBody =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 401 | 413; error: string };

/** Authenticates the internal caller before reading or parsing its request body. */
export async function readServiceRoleJsonBody(
  request: Request,
  serviceRoleKey: string,
  maxBytes: number,
): Promise<ServiceRoleJsonBody> {
  if (!isServiceRoleRequest(request, serviceRoleKey)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  const body = await readBoundedTextBody(request, maxBytes);
  if (!body.ok) return body;

  try {
    return { ok: true, value: JSON.parse(body.text) as unknown };
  } catch {
    return { ok: false, status: 400, error: "invalid JSON" };
  }
}
