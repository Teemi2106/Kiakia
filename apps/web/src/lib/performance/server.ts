import "server-only";

const enabled = process.env.KIAKIA_PERF_DIAGNOSTICS === "1";
const instanceStartedAt = Date.now();
const instanceId = crypto.randomUUID();

export function getServerInstanceDiagnostics() {
  return {
    instance_id: instanceId,
    instance_age_ms: Date.now() - instanceStartedAt,
  };
}

/** Emit low-cardinality server timing data without request URLs or user data. */
export function logServerTiming(
  phase: string,
  durationMs: number,
  details: Record<string, string | number | boolean | null> = {},
) {
  if (!enabled) return;
  // eslint-disable-next-line no-console -- diagnostics are opt-in structured server logs.
  console.info(
    JSON.stringify({
      event: "kiakia_perf",
      phase,
      duration_ms: Math.round(durationMs * 10) / 10,
      ...getServerInstanceDiagnostics(),
      ...details,
    }),
  );
}

/** Time an awaited server operation, including response-body parsing by its caller. */
export async function measureServerTiming<T>(
  phase: string,
  operation: () => Promise<T>,
  details: Record<string, string | number | boolean | null> = {},
): Promise<T> {
  if (!enabled) return operation();
  const startedAt = performance.now();
  try {
    return await operation();
  } finally {
    logServerTiming(phase, performance.now() - startedAt, details);
  }
}

export function getMeasuredSupabaseFetch(requestId?: string): typeof fetch {
  return async (input, init) => {
    if (!enabled) return fetch(input, init);

    const startedAt = performance.now();
    let resource = "unknown";
    try {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const parts = new URL(rawUrl).pathname.split("/").filter(Boolean);
      const candidate = parts[2] ?? "unknown";
      if (/^[a-z0-9_-]+$/i.test(candidate)) resource = candidate;
    } catch {
      // Keep diagnostics useful without ever logging an unparsed URL.
    }

    try {
      const response = await fetch(input, init);
      logServerTiming("supabase_fetch", performance.now() - startedAt, {
        ...(requestId ? { request_id: requestId } : {}),
        resource,
        status: response.status,
      });
      return response;
    } catch (error) {
      logServerTiming("supabase_fetch", performance.now() - startedAt, {
        ...(requestId ? { request_id: requestId } : {}),
        resource,
        status: "network_error",
      });
      throw error;
    }
  };
}
