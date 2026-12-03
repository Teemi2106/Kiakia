export interface HomeBrowseLocation {
  state: string | null;
  coords: { lat: number; lng: number } | null;
}

let currentLocation: HomeBrowseLocation | null = null;
const listeners = new Set<() => void>();

export function getHomeBrowseLocation(): HomeBrowseLocation | null {
  return currentLocation;
}

export function setHomeBrowseLocation(location: HomeBrowseLocation): void {
  currentLocation = location;
  for (const listener of listeners) listener();
}

export function subscribeHomeBrowseLocation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
