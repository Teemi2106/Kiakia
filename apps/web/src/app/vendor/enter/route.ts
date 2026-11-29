import { switchToVendorAction } from "@/app/actions/session";
import { NextResponse, type NextRequest } from "next/server";

/**
 * B2 (independent security review): /vendor/layout.tsx used to call
 * setActiveRole("vendor") directly during a Server Component's render, to
 * fix an earlier /vendor/login-redirect mismatch with requireVendorContext()
 * (see (vendor)/layout.tsx). Next.js 16 forbids writing cookies during
 * render — only Server Actions and Route Handlers may do that (confirmed
 * against next/dist/docs's cookies() reference and the sealed-cookies guard
 * in adapters/request-cookies.js) — so any already-signed-in vendor hitting
 * /vendor/login or /vendor/register threw a runtime error instead of
 * bouncing cleanly to /dashboard.
 *
 * Fix: the layout now redirects an already-vendor-role session here instead
 * of setting the cookie itself. This Route Handler is allowed to write
 * cookies, so it delegates straight to switchToVendorAction() (the same
 * "switch into vendor mode" primitive the rest of the app uses,
 * app/actions/session.ts) rather than duplicating its role check/cookie
 * write/redirect logic — that function already re-verifies the caller
 * actually holds a vendor role (never trusts that only a legitimately
 * vendor-eligible layout could have linked here) and redirects to
 * /onboarding if not.
 *
 * This is a GET handler that changes a cookie, so it must only run as part of
 * the same-origin redirect from /vendor/login or /vendor/register. Require
 * Fetch Metadata to explicitly identify that navigation as same-origin;
 * missing, cross-site, same-site sibling, and direct-navigation requests do
 * not switch the account's active role.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") !== "same-origin") {
    return new NextResponse(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  await switchToVendorAction();
}
