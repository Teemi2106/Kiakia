import "server-only";

/** Email/password account creation stays available on every deployment. */
export function accountRegistrationEnabled(): boolean {
  return true;
}

/** Hide Google sign-in on the sandbox branch and its custom domain. */
export function googleSignInEnabled(): boolean {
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
