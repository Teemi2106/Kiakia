"use client";

import { useEffect } from "react";
import { setHomeBrowseLocation } from "@/lib/customer/home-browse-location-store";

/** Sends current-account location only to this tab's in-memory browse view. */
export function HomeCustomerBrowseLocationSync({
  state,
  coords,
}: {
  state: string | null;
  coords: { lat: number; lng: number } | null;
}) {
  useEffect(() => {
    setHomeBrowseLocation({ state, coords });
  }, [state, coords]);
  return null;
}
