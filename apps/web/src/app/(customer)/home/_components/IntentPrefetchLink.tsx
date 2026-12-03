"use client";

import Link from "next/link";
import { useRef, useState, type ComponentProps } from "react";

const MAX_INTENT_PREFETCHES = 2;
const INTENT_PREFETCH_WINDOW_MS = 30_000;
const intentPrefetchTimes: number[] = [];

function claimIntentPrefetchSlot(): boolean {
  const cutoff = Date.now() - INTENT_PREFETCH_WINDOW_MS;
  while (intentPrefetchTimes[0] !== undefined && intentPrefetchTimes[0] < cutoff) {
    intentPrefetchTimes.shift();
  }
  if (intentPrefetchTimes.length >= MAX_INTENT_PREFETCHES) return false;
  intentPrefetchTimes.push(Date.now());
  return true;
}

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch"> & {
  href: string;
};

/** Prefetch a full dynamic route only after a customer shows intent. */
export function IntentPrefetchLink({ href, children, ...linkProps }: Props) {
  const [prefetchEnabled, setPrefetchEnabled] = useState(false);
  const timer = useRef<number | null>(null);

  function cancelPendingPrefetch() {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }

  function startPrefetch(delay: number) {
    if (prefetchEnabled) return;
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

    cancelPendingPrefetch();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (!claimIntentPrefetchSlot()) return;
      // Link's documented `true` mode fully prefetches dynamic routes too.
      // The component starts in `false` so this work only follows clear intent.
      setPrefetchEnabled(true);
    }, delay);
  }

  return (
    <Link
      {...linkProps}
      href={href}
      prefetch={prefetchEnabled}
      data-intent-prefetch-enabled={prefetchEnabled ? "true" : "false"}
      onPointerEnter={() => startPrefetch(120)}
      onPointerLeave={cancelPendingPrefetch}
      onFocus={() => startPrefetch(0)}
      onBlur={cancelPendingPrefetch}
      onTouchStart={() => startPrefetch(0)}
    >
      {children}
    </Link>
  );
}
