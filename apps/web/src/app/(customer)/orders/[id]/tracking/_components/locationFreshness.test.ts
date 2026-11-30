import { describe, expect, it } from "vitest";

import { isRiderLocationStale, riderLocationAgeMs, RIDER_LOCATION_STALE_AFTER_MS } from "./locationFreshness";

const NOW = Date.parse("2026-11-29T12:00:00.000Z");

describe("rider location freshness", () => {
  it("treats a recent server timestamp as fresh", () => {
    const updatedAt = new Date(NOW - 30_000).toISOString();

    expect(riderLocationAgeMs(updatedAt, NOW)).toBe(30_000);
    expect(isRiderLocationStale(updatedAt, NOW)).toBe(false);
  });

  it("marks a point stale after the 60-second limit", () => {
    const updatedAt = new Date(NOW - RIDER_LOCATION_STALE_AFTER_MS - 1).toISOString();

    expect(isRiderLocationStale(updatedAt, NOW)).toBe(true);
  });

  it("treats a missing, invalid, or not-yet-loaded timestamp as unavailable", () => {
    expect(riderLocationAgeMs(null, NOW)).toBeNull();
    expect(riderLocationAgeMs("not-a-date", NOW)).toBeNull();
    expect(isRiderLocationStale(null, NOW)).toBe(true);
    expect(isRiderLocationStale(new Date(NOW).toISOString(), null)).toBe(true);
  });

  it("does not treat a slightly future server timestamp as stale", () => {
    expect(riderLocationAgeMs(new Date(NOW + 5_000).toISOString(), NOW)).toBe(0);
  });
});
