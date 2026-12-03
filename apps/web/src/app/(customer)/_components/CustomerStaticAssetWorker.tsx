"use client";

import { useEffect } from "react";

/**
 * Installs the shared push/static-assets worker after the first page is usable.
 * The worker only caches immutable Next build assets; public browse data is
 * persisted separately by the browse query cache, and account/checkout traffic
 * never enters the service-worker cache.
 */
export function CustomerStaticAssetWorker() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !window.isSecureContext ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    let timeoutId: number | undefined;
    let idleId: number | undefined;
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const register = () => {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // A failed optional worker must not interfere with browsing.
      });
    };

    if (idleWindow.requestIdleCallback) {
      idleId = idleWindow.requestIdleCallback(register, { timeout: 5000 });
    } else {
      timeoutId = window.setTimeout(register, 1800);
    }

    return () => {
      if (idleId !== undefined) idleWindow.cancelIdleCallback?.(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, []);

  return null;
}
