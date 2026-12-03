import { describe, expect, it } from "vitest";
import { getHomeBrowseCoverage } from "./home-browse-filter-types";

describe("home browse coverage", () => {
  const complete = {
    candidateSourcesComplete: true,
    vendorReadComplete: true,
    vendorResultsTruncated: false,
    dishSourcesComplete: true,
    dishResultsTruncated: false,
  };

  it("marks fully paged and untruncated result sets safe for local narrowing", () => {
    expect(getHomeBrowseCoverage(complete)).toEqual({
      vendorsComplete: true,
      candidateSetComplete: true,
      dishesComplete: true,
    });
  });

  it("does not call vendor results complete when a search source was capped", () => {
    expect(getHomeBrowseCoverage({ ...complete, candidateSourcesComplete: false })).toMatchObject({
      candidateSetComplete: false,
      vendorsComplete: false,
    });
  });

  it("marks output caps and failed paging incomplete", () => {
    expect(getHomeBrowseCoverage({ ...complete, vendorResultsTruncated: true }).vendorsComplete).toBe(false);
    expect(getHomeBrowseCoverage({ ...complete, vendorReadComplete: false }).vendorsComplete).toBe(false);
    expect(getHomeBrowseCoverage({ ...complete, dishResultsTruncated: true }).dishesComplete).toBe(false);
  });
});
