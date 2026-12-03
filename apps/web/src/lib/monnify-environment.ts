export interface MonnifyDeploymentContext {
  vercelEnvironment?: string;
  gitBranch?: string;
}

/**
 * Preview deployments must never start or verify transactions against the
 * live Monnify API. Local and production deployments retain their configured
 * endpoint; Preview and the long-lived sandbox branch are restricted to the
 * HTTPS Monnify sandbox host.
 */
export function assertMonnifyEndpointAllowed(
  baseUrl: string,
  context: MonnifyDeploymentContext,
): void {
  const isPreview = context.vercelEnvironment === "preview" || context.gitBranch === "sandbox";
  if (!isPreview) return;

  let endpoint: URL;
  try {
    endpoint = new URL(baseUrl);
  } catch {
    throw new Error("Monnify API calls in Preview require MONNIFY_BASE_URL=https://sandbox.monnify.com");
  }

  if (endpoint.protocol !== "https:" || endpoint.hostname !== "sandbox.monnify.com") {
    throw new Error("Monnify API calls in Preview require MONNIFY_BASE_URL=https://sandbox.monnify.com");
  }
}
