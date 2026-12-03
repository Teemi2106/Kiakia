import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  PUBLIC_BROWSE_KEY_PREFIX,
  PublicBrowseQueryCache,
} from "./browse-query-cache";

class TestStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const menuKey = `${PUBLIC_BROWSE_KEY_PREFIX}vendor-menu:the-place`;

describe("PublicBrowseQueryCache", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("serves a fresh result from memory without fetching again", async () => {
    const cache = new PublicBrowseQueryCache(undefined);
    const fetcher = vi.fn(async () => ({ vendor: "The Place" }));

    await cache.query(menuKey, fetcher, { staleTimeMs: 5_000 });
    await expect(cache.query(menuKey, fetcher, { staleTimeMs: 5_000 })).resolves.toEqual({
      vendor: "The Place",
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps external-store snapshots referentially stable until the entry changes", async () => {
    const cache = new PublicBrowseQueryCache(undefined);
    cache.seed(menuKey, { revision: 1 });
    const initialSnapshot = cache.getSnapshot(menuKey);

    expect(cache.getSnapshot(menuKey)).toBe(initialSnapshot);
    await cache.query(menuKey, async () => ({ revision: 2 }), { force: true });

    const updatedSnapshot = cache.getSnapshot(menuKey);
    expect(updatedSnapshot).not.toBe(initialSnapshot);
    expect(cache.getSnapshot(menuKey)).toBe(updatedSnapshot);
  });

  it("deduplicates concurrent requests for the same public key", async () => {
    const cache = new PublicBrowseQueryCache(undefined);
    let resolveFetch!: (value: { items: string[] }) => void;
    const fetcher = vi.fn(
      () => new Promise<{ items: string[] }>((resolve) => (resolveFetch = resolve)),
    );

    const first = cache.query(menuKey, fetcher);
    const second = cache.query(menuKey, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.getSnapshot(menuKey).isFetching).toBe(true);

    resolveFetch({ items: ["Jollof Rice"] });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { items: ["Jollof Rice"] },
      { items: ["Jollof Rice"] },
    ]);
  });

  it("re-fetches expired or invalidated data while retaining the last result until refresh", async () => {
    const cache = new PublicBrowseQueryCache(undefined);
    let revision = 0;
    const fetcher = vi.fn(async () => ({ revision: ++revision }));

    await cache.query(menuKey, fetcher, { staleTimeMs: 100, tags: ["vendor-menu"] });
    vi.advanceTimersByTime(101);
    await cache.query(menuKey, fetcher, { staleTimeMs: 100 });
    expect(cache.getCached(menuKey)).toEqual({ revision: 2 });

    cache.invalidate(["vendor-menu"]);
    await cache.query(menuKey, async () => ({ revision: 3 }), { tags: ["vendor-menu"] });
    expect(cache.getCached(menuKey)).toEqual({ revision: 3 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("restores only public browse entries from versioned storage", async () => {
    const storage = new TestStorage();
    const cache = new PublicBrowseQueryCache(storage);
    const publicMenu = {
      vendor: { slug: "the-place", name: "The Place", location_lat: 9.05, location_lng: 7.45 },
      items: [{ name: "Jollof Rice", priceKobo: 250_000 }],
    };
    await cache.query(menuKey, async () => publicMenu, { tags: ["vendor-menu"] });
    cache.seed("private-browse:v1:account", { email: "customer@example.test" });

    const persisted = storage.getItem("kiakia:public-browse:v2");
    expect(persisted).not.toBeNull();
    expect(persisted).toContain(menuKey);
    expect(persisted).not.toContain("customer@example.test");
    expect(persisted).not.toContain("location_lat");
    expect(persisted).not.toContain("location_lng");

    const restored = new PublicBrowseQueryCache(storage);
    expect(restored.getCached(menuKey)).toEqual({
      ...publicMenu,
      vendor: { slug: "the-place", name: "The Place" },
    });
    expect(restored.hasFresh(menuKey, 5_000)).toBe(true);
    await expect(restored.query("account:v1:orders", async () => [])).rejects.toThrow(
      "Browse cache accepts public browse keys only",
    );
  });

  it("drops persisted rows older than the retention window and evicts least-recently-used entries", async () => {
    const storage = new TestStorage();
    const cache = new PublicBrowseQueryCache(storage);
    await cache.query(menuKey, async () => ({ old: true }));
    vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);

    const restored = new PublicBrowseQueryCache(storage);
    expect(restored.getCached(menuKey)).toBeUndefined();

    for (let index = 0; index < 25; index += 1) {
      cache.seed(`${PUBLIC_BROWSE_KEY_PREFIX}fixture:${index}`, index);
      vi.advanceTimersByTime(1);
    }
    expect(cache.getCached(`${PUBLIC_BROWSE_KEY_PREFIX}fixture:0`)).toBeUndefined();
    expect(cache.getCached(`${PUBLIC_BROWSE_KEY_PREFIX}fixture:24`)).toBe(24);
  });

  it("bounds failed-query entries so unique searches cannot grow memory without limit", async () => {
    const cache = new PublicBrowseQueryCache(undefined);
    for (let index = 0; index < 40; index += 1) {
      await expect(
        cache.query(`${PUBLIC_BROWSE_KEY_PREFIX}search:${index}`, async () => {
          throw new Error("offline");
        }),
      ).rejects.toThrow("offline");
    }

    expect(cache.getSnapshot(`${PUBLIC_BROWSE_KEY_PREFIX}search:0`).error).toBeUndefined();
    expect(cache.getSnapshot(`${PUBLIC_BROWSE_KEY_PREFIX}search:39`).error?.message).toBe("offline");
  });

  it("caps persisted UTF-8 bytes and treats quota failures as a cache miss", async () => {
    const storage = new TestStorage();
    const cache = new PublicBrowseQueryCache(storage);
    await cache.query(menuKey, async () => ({ label: "₦".repeat(600_000) }));
    expect(storage.getItem("kiakia:public-browse:v2")).toBeNull();
    await cache.query(`${PUBLIC_BROWSE_KEY_PREFIX}menu:small`, async () => ({ label: "small" }));
    const persisted = storage.getItem("kiakia:public-browse:v2");
    expect(persisted).not.toBeNull();
    expect(new TextEncoder().encode(persisted!).byteLength).toBeLessThanOrEqual(1_500_000);

    const unavailableStorage = {
      getItem() { throw new Error("storage unavailable"); },
      setItem() { throw new Error("quota exceeded"); },
      removeItem() { throw new Error("storage unavailable"); },
    };
    const withoutStorage = new PublicBrowseQueryCache(unavailableStorage);
    await expect(withoutStorage.query(menuKey, async () => ({ ok: true }))).resolves.toEqual({ ok: true });
  });

  it("removes oversized or corrupt persisted envelopes without breaking the cache", async () => {
    const storage = new TestStorage();
    storage.setItem("kiakia:public-browse:v2", "not-json");
    const cache = new PublicBrowseQueryCache(storage);
    expect(storage.getItem("kiakia:public-browse:v2")).toBeNull();
    await expect(cache.query(menuKey, async () => ({ ok: true }))).resolves.toEqual({ ok: true });

    storage.setItem("kiakia:public-browse:v2", "x".repeat(1_500_001));
    const oversized = new PublicBrowseQueryCache(storage);
    expect(oversized.getCached(menuKey)).toBeUndefined();
    expect(storage.getItem("kiakia:public-browse:v2")).toBeNull();
  });

  it("removes coordinate-bearing entries from the previous persistence schema", () => {
    const storage = new TestStorage();
    storage.setItem("kiakia:public-browse:v1", JSON.stringify({
      schema: 1,
      entries: [{
        key: menuKey,
        data: { vendor: { location_lat: 9.05, location_lng: 7.45 } },
        updatedAt: Date.now(),
        tags: [],
      }],
    }));

    const cache = new PublicBrowseQueryCache(storage);

    expect(storage.getItem("kiakia:public-browse:v1")).toBeNull();
    expect(cache.getCached(menuKey)).toBeUndefined();
  });
});
