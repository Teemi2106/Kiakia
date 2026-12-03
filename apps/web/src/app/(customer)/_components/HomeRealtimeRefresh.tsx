"use client";

import { useEffect, useState, type ComponentType } from "react";

type RealtimeRefreshProps = { table: "orders"; filter: string; topic: string };
type RealtimeRefreshComponent = ComponentType<RealtimeRefreshProps>;

/** Keep the realtime client out of the anonymous home bundle. */
export function HomeRealtimeRefresh({
  customerId,
}: {
  customerId: string | null;
}) {
  const [RealtimeRefresh, setRealtimeRefresh] = useState<RealtimeRefreshComponent | null>(null);

  useEffect(() => {
    if (!customerId) return;
    let cancelled = false;
    const load = () => {
      void import("@/lib/realtime/RealtimeRefresh")
        .then((module) => {
          if (!cancelled) setRealtimeRefresh(() => module.RealtimeRefresh);
        })
        .catch(() => undefined);
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      const handle = idleWindow.requestIdleCallback(load, { timeout: 3_000 });
      return () => {
        cancelled = true;
        idleWindow.cancelIdleCallback?.(handle);
      };
    }
    const handle = window.setTimeout(load, 1_500);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [customerId]);

  if (!customerId || !RealtimeRefresh) return null;

  return (
    <RealtimeRefresh
      table="orders"
      filter={`customer_id=eq.${customerId}`}
      topic={`customer-home-${customerId}`}
    />
  );
}
