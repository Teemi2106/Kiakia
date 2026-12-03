import { getActiveRole } from "@/lib/auth/active-role";
import { getFleetMembership, getOptionalSession, getRoles, hasRole, VENDOR_ROLES } from "@/lib/auth/dal";
import { getCustomerBootstrap } from "@/lib/customer/bootstrap";
import type { CustomerSnapshot } from "@/lib/customer/types";

export const dynamic = "force-dynamic";

const EMPTY_SNAPSHOT = (userId: string): CustomerSnapshot => ({
  userId,
  cart: null,
  lines: [],
  unreadCount: 0,
  addressLabel: null,
});

/** Authenticated, own-account shell data. It is never cached by the browser. */
export async function GET() {
  const headers = { "Cache-Control": "private, no-store, max-age=0" };
  try {
    const session = await getOptionalSession();
    if (!session) return Response.json({ snapshot: null }, { headers });

    const results = await Promise.allSettled([
      getRoles(),
      getActiveRole(),
      getCustomerBootstrap(session.userId),
      getFleetMembership(),
    ]);
    const roles = results[0].status === "fulfilled" ? results[0].value : [];
    const activeRole = results[1].status === "fulfilled" ? results[1].value : null;
    const snapshot = results[2].status === "fulfilled" ? results[2].value : EMPTY_SNAPSHOT(session.userId);
    const fleet = results[3].status === "fulfilled" ? results[3].value : null;
    const canSwitchToVendor = hasRole(roles, ...VENDOR_ROLES);

    return Response.json({
      snapshot,
      canSwitchToVendor,
      isFleetManager: fleet !== null,
      ...(canSwitchToVendor && activeRole === "vendor" ? { redirectTo: "/dashboard" } : {}),
    }, { headers });
  } catch {
    return Response.json({ error: "Customer shell is temporarily unavailable" }, { status: 503, headers });
  }
}
