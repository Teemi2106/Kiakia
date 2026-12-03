export type HomeBrowseHistoryMode = "push" | "replace";

/** Update browse controls without requesting a new React Server Component tree. */
export function updateHomeBrowseUrl(
  params: URLSearchParams,
  mode: HomeBrowseHistoryMode = "push",
): void {
  const query = params.toString();
  const href = query ? `/home?${query}` : "/home";
  window.history[mode === "push" ? "pushState" : "replaceState"]({}, "", href);
}

export function paramsFromCurrentLocation(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}
