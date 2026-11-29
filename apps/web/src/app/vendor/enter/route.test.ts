import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const switchToVendorAction = vi.fn();
vi.mock("@/app/actions/session", () => ({ switchToVendorAction: () => switchToVendorAction() }));

const { GET } = await import("./route");

describe("GET /vendor/enter", () => {
  beforeEach(() => switchToVendorAction.mockReset());

  it("switches only for an explicitly same-origin navigation", async () => {
    switchToVendorAction.mockResolvedValue(undefined);
    const request = new NextRequest("http://localhost/vendor/enter", {
      headers: { "sec-fetch-site": "same-origin" },
    });

    await expect(GET(request)).resolves.toBeUndefined();
    expect(switchToVendorAction).toHaveBeenCalledOnce();
  });

  it.each([undefined, "cross-site", "same-site", "none"])(
    "rejects Fetch Metadata site %s without changing active role",
    async (site) => {
      const headers = new Headers();
      if (site) headers.set("sec-fetch-site", site);
      const request = new NextRequest("http://localhost/vendor/enter", { headers });

      const response = await GET(request);
      expect(response).toBeInstanceOf(Response);
      if (!(response instanceof Response)) throw new Error("expected rejected requests to return a response");
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(switchToVendorAction).not.toHaveBeenCalled();
    },
  );
});
