import "server-only";

/**
 * Keep account creation closed on the sandbox deployment. The branch check
 * covers Vercel Preview deployments; the site URL check also covers custom
 * deployments that do not expose Vercel's system environment variables.
 */
export function accountRegistrationEnabled(): boolean {
  if (process.env.VERCEL_GIT_COMMIT_REF?.toLowerCase() === "sandbox") {
    return false;
  }

  try {
    const hostname = new URL(
      process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
    ).hostname.toLowerCase();
    return hostname !== "sandbox.kiakia.ng";
  } catch {
    return true;
  }
}
