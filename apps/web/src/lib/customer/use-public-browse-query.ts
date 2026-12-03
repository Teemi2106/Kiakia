"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  publicBrowseCache,
  type PublicBrowseSnapshot,
} from "./browse-query-cache";

export function usePublicBrowseQuery<T>({
  key,
  queryFn,
  tags,
  staleTimeMs = 20_000,
  initialData,
  enabled = true,
}: {
  key: string;
  queryFn: () => Promise<T>;
  tags: readonly string[];
  staleTimeMs?: number;
  initialData?: T;
  enabled?: boolean;
}) {
  const initialSnapshot = useMemo<PublicBrowseSnapshot<T> | undefined>(
    () => initialData === undefined
      ? undefined
      : Object.freeze({
          data: initialData,
          error: undefined,
          isFetching: false,
          // A stable server snapshot must stay pure during render. The cache's
          // seed operation assigns its real freshness timestamp after mount.
          updatedAt: 0,
          invalidated: false,
        }),
    [initialData],
  );

  const subscribe = useCallback(
    (listener: () => void) => publicBrowseCache.subscribe(key, listener),
    [key],
  );
  const getSnapshot = useCallback(() => {
    const snapshot = publicBrowseCache.getSnapshot<T>(key);
    return snapshot.data === undefined && initialSnapshot ? initialSnapshot : snapshot;
  }, [initialSnapshot, key]);
  const getServerSnapshot = useCallback(
    () => initialSnapshot ?? publicBrowseCache.getSnapshot<T>(key),
    [initialSnapshot, key],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const refetch = useCallback(
    () => publicBrowseCache.query(key, queryFn, { tags, staleTimeMs, force: true }),
    [key, queryFn, staleTimeMs, tags],
  );

  useEffect(() => {
    if (!enabled) return;
    if (initialData !== undefined) publicBrowseCache.seed(key, initialData, tags);
    if (!publicBrowseCache.hasFresh(key, staleTimeMs)) {
      void publicBrowseCache.query(key, queryFn, { tags, staleTimeMs }).catch(() => undefined);
    }
  }, [enabled, initialData, key, queryFn, snapshot.invalidated, staleTimeMs, tags]);

  useEffect(() => {
    if (!enabled || !snapshot.data || snapshot.isFetching) return;
    const remaining = Math.max(0, staleTimeMs - (Date.now() - snapshot.updatedAt));
    const timer = window.setTimeout(() => {
      void publicBrowseCache.query(key, queryFn, { tags, staleTimeMs }).catch(() => undefined);
    }, remaining);
    const refreshIfStale = () => {
      if (!publicBrowseCache.hasFresh(key, staleTimeMs)) {
        void publicBrowseCache.query(key, queryFn, { tags, staleTimeMs }).catch(() => undefined);
      }
    };
    window.addEventListener("focus", refreshIfStale);
    window.addEventListener("online", refreshIfStale);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refreshIfStale);
      window.removeEventListener("online", refreshIfStale);
    };
  }, [enabled, key, queryFn, snapshot.data, snapshot.invalidated, snapshot.isFetching, snapshot.updatedAt, staleTimeMs, tags]);

  // Before the first effect starts the request, an empty enabled query is a
  // loading state rather than a failed request. This keeps server-rendered
  // shells from briefly showing a misleading offline error.
  const isFetching = snapshot.isFetching || (
    enabled && snapshot.data === undefined && snapshot.error === undefined
  );

  return { ...snapshot, isFetching, refetch };
}
