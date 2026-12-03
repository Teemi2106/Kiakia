import { describe, expect, it } from "vitest";
import {
  parseHomeBrowseFilterParams,
  publicHomeFilterCacheKey,
  publicHomeFilterTag,
  serializeHomeBrowseFilterParams,
} from "./home-browse-filter-params";

describe("public home filter query", () => {
  it("validates categories, search length, and supported flags", () => {
    expect(parseHomeBrowseFilterParams(new URLSearchParams("category=rice_dishes&open=1&quick=1")).success).toBe(true);
    expect(parseHomeBrowseFilterParams(new URLSearchParams("category=made_up")).success).toBe(false);
    expect(parseHomeBrowseFilterParams(new URLSearchParams(`q=${"x".repeat(81)}`)).success).toBe(false);
    expect(parseHomeBrowseFilterParams(new URLSearchParams("open=yes")).success).toBe(false);
    expect(parseHomeBrowseFilterParams(new URLSearchParams("account_id=private")).success).toBe(false);
  });

  it("normalizes blank values and builds location-isolated public cache keys", () => {
    const parsed = parseHomeBrowseFilterParams(new URLSearchParams("state=%20Lagos%20&q=%20rice%20&sort=rating"));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.state).toBe("Lagos");
    expect(parsed.data.q).toBe("rice");
    expect(serializeHomeBrowseFilterParams(parsed.data)).toContain("state=Lagos");
    expect(publicHomeFilterCacheKey({ ...parsed.data, state: "Lagos" })).not.toBe(
      publicHomeFilterCacheKey({ ...parsed.data, state: "Kano" }),
    );
    expect(publicHomeFilterCacheKey({ ...parsed.data, state: "Lagos", category: "rice_dishes" })).not.toBe(
      publicHomeFilterCacheKey({ ...parsed.data, state: "Lagos", category: "soups" }),
    );
    expect(publicHomeFilterTag(" Lagos ")).toBe("home-filter:lagos");
  });

  it("rejects unknown and repeated public query parameters", () => {
    expect(parseHomeBrowseFilterParams(new URLSearchParams("state=Lagos&debug=1")).success).toBe(false);
    expect(parseHomeBrowseFilterParams(new URLSearchParams("state=Lagos&state=Kano")).success).toBe(false);
  });

  it("uses the same cache key for equivalent omitted and default name sorts", () => {
    const base = { state: "Lagos", category: "soups" };
    expect(publicHomeFilterCacheKey(base)).toBe(publicHomeFilterCacheKey({ ...base, sort: "name" }));
  });
});
