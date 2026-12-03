import { describe, expect, it } from "vitest";
import { assertMonnifyEndpointAllowed } from "./monnify-environment";

describe("assertMonnifyEndpointAllowed", () => {
  it("allows the HTTPS Monnify sandbox endpoint on Preview", () => {
    expect(() => assertMonnifyEndpointAllowed("https://sandbox.monnify.com", { vercelEnvironment: "preview" })).not.toThrow();
  });

  it("blocks the live Monnify endpoint on Preview", () => {
    expect(() => assertMonnifyEndpointAllowed("https://api.monnify.com", { vercelEnvironment: "preview" }))
      .toThrow("Monnify API calls in Preview require MONNIFY_BASE_URL=https://sandbox.monnify.com");
  });

  it("blocks non-HTTPS and lookalike hosts on the sandbox branch", () => {
    expect(() => assertMonnifyEndpointAllowed("http://sandbox.monnify.com", { gitBranch: "sandbox" })).toThrow();
    expect(() => assertMonnifyEndpointAllowed("https://sandbox.monnify.com.attacker.invalid", { gitBranch: "sandbox" })).toThrow();
  });

  it("does not restrict local development or production deployments", () => {
    expect(() => assertMonnifyEndpointAllowed("http://127.0.0.1:59080", { vercelEnvironment: "development" })).not.toThrow();
    expect(() => assertMonnifyEndpointAllowed("https://api.monnify.com", { vercelEnvironment: "production" })).not.toThrow();
  });
});
