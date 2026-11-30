export const RIDER_LOCATION_STALE_AFTER_MS = 60_000;

export function riderLocationAgeMs(updatedAt: string | null, now: number | null): number | null {
  if (updatedAt === null || now === null) return null;
  const updatedAtMs = Date.parse(updatedAt);
  if (!Number.isFinite(updatedAtMs)) return null;
  return Math.max(0, now - updatedAtMs);
}

export function isRiderLocationStale(updatedAt: string | null, now: number | null): boolean {
  const ageMs = riderLocationAgeMs(updatedAt, now);
  return ageMs === null || ageMs > RIDER_LOCATION_STALE_AFTER_MS;
}
