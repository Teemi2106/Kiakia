import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { HomeBrowseExperience } from "./_components/HomeBrowseExperience";
import { HomePersonalContent, type BrowseLocationPreference } from "./_components/HomePersonalContent";

export const metadata: Metadata = { title: "Home" };

export default async function CustomerHomePage() {
  const rawLocation = (await cookies()).get("kk_delivery_location")?.value;
  const initialLocation = parseLocationPreference(rawLocation);

  return (
    <HomeBrowseExperience
      initialState={initialLocation.state}
      initialCoords={initialLocation.coords}
      personalContent={
        <Suspense fallback={<HomePersonalFallback />}>
          <HomePersonalContent fallbackLocation={initialLocation} />
        </Suspense>
      }
    />
  );
}

function parseLocationPreference(raw: string | undefined): BrowseLocationPreference {
  if (!raw) return { state: null, coords: null };
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as {
      lat?: unknown;
      lng?: unknown;
      state?: unknown;
    };
    const validCoords =
      typeof parsed.lat === "number" && Number.isFinite(parsed.lat) &&
      typeof parsed.lng === "number" && Number.isFinite(parsed.lng) &&
      parsed.lat >= 4.2 && parsed.lat <= 13.9 && parsed.lng >= 2.6 && parsed.lng <= 14.7;
    const state = typeof parsed.state === "string" && parsed.state.trim().length <= 80
      ? parsed.state.trim()
      : null;
    return {
      state,
      coords: validCoords ? { lat: parsed.lat as number, lng: parsed.lng as number } : null,
    };
  } catch {
    return { state: null, coords: null };
  }
}

function HomePersonalFallback() {
  return <div aria-hidden="true" className="min-h-[145px] animate-pulse rounded-[1.5rem] bg-kk-line/25 sm:min-h-[240px] sm:rounded-[2rem]" />;
}
