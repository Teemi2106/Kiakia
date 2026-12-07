import { describe, expect, it } from "vitest";
import { formatSettlementDateTime } from "./settlement-format";

describe("formatSettlementDateTime", () => {
  it("uses Africa/Lagos when formatting scheduled settlement timestamps", () => {
    expect(formatSettlementDateTime("2026-01-01T00:00:00.000Z")).toMatch(/^1 Jan, 0?1:00(?: ?am)?$/i);
  });

  it("returns an empty string for missing or invalid input", () => {
    expect(formatSettlementDateTime(null)).toBe("");
    expect(formatSettlementDateTime("not-a-date")).toBe("");
  });
});
