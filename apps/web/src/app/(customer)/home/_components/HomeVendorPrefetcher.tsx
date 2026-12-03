"use client";

import { useEffect } from "react";
import { prefetchPublicVendorMenu } from "@/lib/customer/public-browse-client";

const MAX_WARM_MENUS = 2;

/**
 * Warm at most two public menus from home when a card becomes visible or gets
 * keyboard/pointer intent. IntentPrefetchLink handles full dynamic route-code
 * prefetch on direct intent; router.prefetch here would start an automatic,
 * partial route stream first and can occupy the same Next cache entry.
 */
export function HomeVendorPrefetcher() {
  useEffect(() => {
    document.documentElement.dataset.kiakiaVendorPrefetchReady = "true";
    const connection = (navigator as Navigator & {
      connection?: { effectiveType?: string; saveData?: boolean };
    }).connection;
    if (
      navigator.onLine === false ||
      connection?.saveData ||
      connection?.effectiveType === "slow-2g" ||
      connection?.effectiveType === "2g"
    ) {
      return;
    }

    const queued = new Set<string>();
    const active = new Set<string>();
    const dispatchedMenus = new Set<string>();
    const queue: string[] = [];
    let idleHandle: number | null = null;
    let idleTimer: number | null = null;
    let observer: IntersectionObserver | null = null;
    let intentTimer: number | null = null;
    let disposed = false;

    const pump = () => {
      while (
        !disposed &&
        active.size < MAX_WARM_MENUS &&
        dispatchedMenus.size < MAX_WARM_MENUS &&
        queue.length > 0
      ) {
        const href = queue.shift();
        if (!href) continue;
        queued.delete(href);
        if (dispatchedMenus.has(href)) continue;
        active.add(href);
        dispatchedMenus.add(href);
        const slug = href.slice("/vendors/".length).split(/[?#]/, 1)[0];
        if (!slug) {
          active.delete(href);
          continue;
        }
        void prefetchPublicVendorMenu(decodeURIComponent(slug))
          .catch(() => undefined)
          .finally(() => active.delete(href));
      }
    };

    const enqueue = (anchor: HTMLAnchorElement, isIntent: boolean) => {
      const href = anchor.getAttribute("href");
      if (!href || !href.startsWith("/vendors/") || active.has(href) || queued.has(href) || dispatchedMenus.has(href)) {
        return;
      }
      const slug = href.slice("/vendors/".length).split(/[?#]/, 1)[0];
      if (!slug || slug.includes("/")) return;
      queued.add(href);
      if (isIntent) queue.unshift(href);
      else queue.push(href);
      pump();
    };

    const observeVisibleCards = () => {
      if (disposed) return;
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && entry.target instanceof HTMLAnchorElement) {
              enqueue(entry.target, false);
              observer?.unobserve(entry.target);
            }
          }
        },
        { rootMargin: "100px 0px" },
      );
      document.querySelectorAll<HTMLAnchorElement>("a[data-home-vendor-prefetch]").forEach((anchor) => {
        observer?.observe(anchor);
      });
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      idleHandle = idleWindow.requestIdleCallback(observeVisibleCards, { timeout: 2500 });
    } else {
      idleTimer = window.setTimeout(observeVisibleCards, 1000);
    }

    const handleIntent = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>("a[data-home-vendor-prefetch]");
      if (!anchor) return;
      if (intentTimer !== null) window.clearTimeout(intentTimer);
      // Ignore incidental pointer crossings while preserving keyboard focus as
      // a clear, immediate signal that the vendor is the next destination.
      const delay = event.type === "focusin" ? 0 : 120;
      intentTimer = window.setTimeout(() => enqueue(anchor, true), delay);
    };

    document.addEventListener("pointerover", handleIntent, true);
    document.addEventListener("focusin", handleIntent, true);

    return () => {
      disposed = true;
      delete document.documentElement.dataset.kiakiaVendorPrefetchReady;
      observer?.disconnect();
      if (idleHandle !== null) idleWindow.cancelIdleCallback?.(idleHandle);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      if (intentTimer !== null) window.clearTimeout(intentTimer);
      document.removeEventListener("pointerover", handleIntent, true);
      document.removeEventListener("focusin", handleIntent, true);
    };
  }, []);

  return null;
}
