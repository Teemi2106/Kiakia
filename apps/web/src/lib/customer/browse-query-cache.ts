"use client";

/**
 * Small public-browse cache shared by customer home and vendor routes.
 * Only data returned by anonymous, public browse endpoints belongs here.
 * Never put carts, addresses, account data, checkout data, or payment state in
 * this cache. Location is represented only by a coarse state query key.
 */

export const PUBLIC_BROWSE_KEY_PREFIX = "public-browse:v1:";
const LEGACY_STORAGE_KEY = "kiakia:public-browse:v1";
const STORAGE_KEY = "kiakia:public-browse:v2";
const MAX_MEMORY_ENTRIES = 24;
const MAX_PERSISTED_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PERSISTED_BYTES = 1_500_000;
const PERSISTED_SCHEMA = 2;

export type PublicBrowseSnapshot<T> = Readonly<{
  data: T | undefined;
  error: Error | undefined;
  isFetching: boolean;
  updatedAt: number;
  invalidated: boolean;
}>;

type CacheEntry = {
  data: unknown;
  snapshot: PublicBrowseSnapshot<unknown>;
  error?: Error;
  isFetching: boolean;
  updatedAt: number;
  accessedAt: number;
  tags: readonly string[];
  invalidated: boolean;
};

type PersistedEntry = {
  key: string;
  data: unknown;
  updatedAt: number;
  tags: string[];
  invalidated?: boolean;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type PublicBrowseQueryOptions = {
  tags?: readonly string[];
  staleTimeMs?: number;
  force?: boolean;
};

const EMPTY_SNAPSHOT: PublicBrowseSnapshot<never> = Object.freeze({
  data: undefined,
  error: undefined,
  isFetching: false,
  updatedAt: 0,
  invalidated: false,
});

function snapshotOf(entry: CacheEntry): PublicBrowseSnapshot<unknown> {
  const snapshot: PublicBrowseSnapshot<unknown> = Object.freeze({
    data: entry.data,
    error: entry.error,
    isFetching: entry.isFetching,
    updatedAt: entry.updatedAt,
    invalidated: entry.invalidated,
  });
  entry.snapshot = snapshot;
  return snapshot;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function omitExactCoordinates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitExactCoordinates);
  if (!value || typeof value !== "object") return value;
  const safe: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[_-]/g, "");
    if (["lat", "lng", "latitude", "longitude", "locationlat", "locationlng", "coordinates", "coords"].includes(normalized)) {
      continue;
    }
    safe[key] = omitExactCoordinates(nested);
  }
  return safe;
}

function safeStorage(): StorageLike | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function isPersistedEntry(value: unknown): value is PersistedEntry {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<PersistedEntry>;
  return (
    typeof row.key === "string" &&
    row.key.startsWith(PUBLIC_BROWSE_KEY_PREFIX) &&
    typeof row.updatedAt === "number" &&
    Array.isArray(row.tags) &&
    "data" in row
  );
}

/** Public for deterministic cache tests; app code should use the singleton. */
export class PublicBrowseQueryCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly storage?: StorageLike;
  private persistSchedule: { kind: "idle" | "timeout"; handle: number } | null = null;

  constructor(storage: StorageLike | undefined = safeStorage()) {
    this.storage = storage;
    this.restore();
    if (this.storage && typeof window !== "undefined") {
      try {
        if (this.storage === window.localStorage) window.addEventListener("pagehide", this.flushPendingPersist);
      } catch {
        // Storage access can be blocked in private or sandboxed browser contexts.
      }
    }
  }

  subscribe(key: string, listener: () => void): () => void {
    const subscribers = this.listeners.get(key) ?? new Set<() => void>();
    subscribers.add(listener);
    this.listeners.set(key, subscribers);
    return () => {
      subscribers.delete(listener);
      if (subscribers.size === 0) this.listeners.delete(key);
    };
  }

  getSnapshot<T>(key: string): PublicBrowseSnapshot<T> {
    const entry = this.entries.get(key);
    if (!entry) return EMPTY_SNAPSHOT as PublicBrowseSnapshot<T>;
    entry.accessedAt = Date.now();
    return entry.snapshot as PublicBrowseSnapshot<T>;
  }

  getCached<T>(key: string): T | undefined {
    return this.entries.get(key)?.data as T | undefined;
  }

  hasFresh(key: string, staleTimeMs: number): boolean {
    const entry = this.entries.get(key);
    return Boolean(
      entry &&
        !entry.invalidated &&
        entry.data !== undefined &&
        Date.now() - entry.updatedAt < staleTimeMs,
    );
  }

  seed<T>(key: string, data: T, tags: readonly string[] = []): void {
    if (!this.isPublicKey(key)) return;
    const existing = this.entries.get(key);
    if (existing?.data !== undefined) return;
    this.entries.set(key, {
      data,
      snapshot: EMPTY_SNAPSHOT,
      isFetching: false,
      updatedAt: Date.now(),
      accessedAt: Date.now(),
      tags: [...tags],
      invalidated: false,
    });
    snapshotOf(this.entries.get(key)!);
    this.notify(key);
    this.prune();
    this.schedulePersist();
  }

  async query<T>(
    key: string,
    fetcher: () => Promise<T>,
    options: PublicBrowseQueryOptions = {},
  ): Promise<T> {
    if (!this.isPublicKey(key)) throw new Error("Browse cache accepts public browse keys only");
    const staleTimeMs = options.staleTimeMs ?? 20_000;
    const existing = this.entries.get(key);
    if (!options.force && this.hasFresh(key, staleTimeMs)) {
      return existing!.data as T;
    }
    const prior = this.inFlight.get(key);
    if (prior) return prior as Promise<T>;

    const entry: CacheEntry = existing ?? {
      data: undefined,
      snapshot: EMPTY_SNAPSHOT,
      isFetching: false,
      updatedAt: 0,
      accessedAt: Date.now(),
      tags: [],
      invalidated: false,
    };
    entry.isFetching = true;
    entry.error = undefined;
    entry.accessedAt = Date.now();
    entry.tags = [...new Set([...entry.tags, ...(options.tags ?? [])])];
    this.entries.set(key, entry);
    snapshotOf(entry);
    this.prune();
    this.notify(key);

    let result: Promise<T>;
    try {
      result = fetcher();
    } catch (error) {
      result = Promise.reject(error);
    }
    const request = result
      .then((data) => {
        const current = this.entries.get(key) ?? entry;
        current.data = data;
        current.error = undefined;
        current.isFetching = false;
        current.updatedAt = Date.now();
        current.accessedAt = Date.now();
        current.invalidated = false;
        snapshotOf(current);
        this.entries.set(key, current);
        this.prune();
        this.notify(key);
        this.schedulePersist();
        return data;
      })
      .catch((error: unknown) => {
        const current = this.entries.get(key) ?? entry;
        current.error = asError(error);
        current.isFetching = false;
        snapshotOf(current);
        current.accessedAt = Date.now();
        this.entries.set(key, current);
        this.prune();
        this.notify(key);
        throw current.error;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  invalidate(tags: readonly string[]): void {
    const matches = new Set(tags);
    for (const [key, entry] of this.entries) {
      if (entry.tags.some((tag) => matches.has(tag))) {
        entry.invalidated = true;
        snapshotOf(entry);
        this.notify(key);
      }
    }
    this.schedulePersist();
  }

  remove(key: string): void {
    this.entries.delete(key);
    this.notify(key);
    this.schedulePersist();
  }

  private isPublicKey(key: string): boolean {
    return key.startsWith(PUBLIC_BROWSE_KEY_PREFIX);
  }

  private notify(key: string): void {
    for (const listener of this.listeners.get(key) ?? []) listener();
  }

  private schedulePersist(): void {
    if (!this.storage) return;
    if (typeof window === "undefined") {
      // Keep deterministic in-memory/fake-storage tests synchronous.
      this.persist();
      return;
    }
    if (this.persistSchedule) return;

    const run = () => {
      this.persistSchedule = null;
      this.persist();
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    };
    if (idleWindow.requestIdleCallback) {
      this.persistSchedule = {
        kind: "idle",
        handle: idleWindow.requestIdleCallback(run, { timeout: 1_000 }),
      };
      return;
    }
    this.persistSchedule = { kind: "timeout", handle: window.setTimeout(run, 0) };
  }

  private readonly flushPendingPersist = (): void => {
    const scheduled = this.persistSchedule;
    if (!scheduled) return;
    this.persistSchedule = null;
    if (scheduled.kind === "idle") {
      const idleWindow = window as Window & { cancelIdleCallback?: (handle: number) => void };
      idleWindow.cancelIdleCallback?.(scheduled.handle);
    } else {
      window.clearTimeout(scheduled.handle);
    }
    this.persist();
  };

  private restore(): void {
    if (!this.storage) return;
    // Older cache envelopes included exact vendor coordinates. Retire them
    // instead of restoring those values after the coordinate scrub change.
    try {
      this.storage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Storage is optional; failure to clean an old envelope must not break browsing.
    }
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return;
      if (new TextEncoder().encode(raw).byteLength > MAX_PERSISTED_BYTES) {
        this.storage.removeItem(STORAGE_KEY);
        return;
      }
      const envelope = JSON.parse(raw) as { schema?: unknown; entries?: unknown };
      if (envelope.schema !== PERSISTED_SCHEMA || !Array.isArray(envelope.entries)) {
        this.storage.removeItem(STORAGE_KEY);
        return;
      }
      const now = Date.now();
      for (const value of envelope.entries) {
        if (!isPersistedEntry(value)) continue;
        if (value.updatedAt > now || now - value.updatedAt > MAX_PERSISTED_AGE_MS) continue;
        this.entries.set(value.key, {
          data: value.data,
          snapshot: EMPTY_SNAPSHOT,
          isFetching: false,
          updatedAt: value.updatedAt,
          accessedAt: now,
          tags: value.tags.filter((tag): tag is string => typeof tag === "string"),
          invalidated: value.invalidated === true,
        });
        snapshotOf(this.entries.get(value.key)!);
      }
      this.prune();
    } catch {
      try {
        this.storage.removeItem(STORAGE_KEY);
      } catch {
        // Storage is optional; malformed or blocked storage is a cache miss.
      }
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (entry.data !== undefined && now - entry.updatedAt > MAX_PERSISTED_AGE_MS) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size > MAX_MEMORY_ENTRIES) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].accessedAt - b[1].accessedAt)[0];
      if (!oldest) break;
      this.entries.delete(oldest[0]);
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const candidates = [...this.entries.entries()]
        .filter(([key, entry]) => this.isPublicKey(key) && entry.data !== undefined)
        .sort((a, b) => b[1].accessedAt - a[1].accessedAt)
        .map(([key, entry]) => ({
          key,
          // Exact points belong in memory for distance sorting, not on disk.
          data: omitExactCoordinates(entry.data),
          updatedAt: entry.updatedAt,
          tags: [...entry.tags],
          invalidated: entry.invalidated,
        }));
      const rows: string[] = [];
      const encoder = new TextEncoder();
      const prefix = `{"schema":${PERSISTED_SCHEMA},"entries":[`;
      const suffix = "]}";
      let envelopeBytes = encoder.encode(prefix + suffix).byteLength;
      for (const candidate of candidates) {
        const serialized = JSON.stringify(candidate);
        const candidateBytes = encoder.encode(serialized).byteLength;
        const separatorBytes = rows.length > 0 ? 1 : 0;
        if (envelopeBytes + candidateBytes + separatorBytes > MAX_PERSISTED_BYTES) continue;
        rows.push(serialized);
        envelopeBytes += candidateBytes + separatorBytes;
      }
      if (rows.length === 0) {
        this.storage.removeItem(STORAGE_KEY);
        return;
      }
      this.storage.setItem(STORAGE_KEY, `${prefix}${rows.join(",")}${suffix}`);
    } catch {
      // Quota, disabled storage, and private-mode errors must not break browsing.
    }
  }
}

export const publicBrowseCache = new PublicBrowseQueryCache();

export function invalidatePublicBrowse(tags: readonly string[]): void {
  publicBrowseCache.invalidate(tags);
}
