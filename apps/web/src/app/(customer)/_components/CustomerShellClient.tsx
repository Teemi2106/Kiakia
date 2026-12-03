"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CustomerBottomNav } from "./CustomerBottomNav";
import { CustomerPageFrame } from "./CustomerPageFrame";
import { CustomerStaticAssetWorker } from "./CustomerStaticAssetWorker";
import { StoreNotice } from "./StoreNotice";
import { CartFab } from "../cart/_components/CartFab";
import { CustomerStoreProvider } from "@/lib/customer/CustomerStoreProvider";
import { GUEST_USER_ID } from "@/lib/customer/guest-cart";
import type { CustomerSnapshot } from "@/lib/customer/types";
import type { Theme } from "@/lib/theme";

const CartDrawer = dynamic(
  () => import("../cart/_components/CartDrawer").then((module) => module.CartDrawer),
  { ssr: false, loading: () => null },
);
const MobileAppPrompt = dynamic(
  () => import("@/app/_components/MobileAppPrompt").then((module) => module.MobileAppPrompt),
  { ssr: false, loading: () => null },
);

const GUEST_SNAPSHOT: CustomerSnapshot = {
  userId: GUEST_USER_ID,
  cart: null,
  lines: [],
  unreadCount: 0,
  addressLabel: null,
};

interface ShellBootstrap {
  snapshot: CustomerSnapshot;
  canSwitchToVendor: boolean;
  isFleetManager: boolean;
  redirectTo?: string;
}

export function CustomerShellClient({
  children,
  cart,
  theme,
}: {
  children: ReactNode;
  cart: ReactNode;
  theme: Theme;
}) {
  const router = useRouter();
  const [bootstrap, setBootstrap] = useState<ShellBootstrap>({
    snapshot: GUEST_SNAPSHOT,
    canSwitchToVendor: false,
    isFleetManager: false,
  });

  useEffect(() => {
    let disposed = false;
    let complete = false;
    let loading = false;
    const controller = new AbortController();

    const loadBootstrap = async () => {
      if (complete || loading || disposed || navigator.onLine === false) return;
      loading = true;
      try {
        const response = await fetch("/api/customer/bootstrap", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        if (!response.ok) return;
        const data = await response.json() as ShellBootstrap | { snapshot: null };
        complete = true;
        if (disposed || !data.snapshot) return;
        const next = data as ShellBootstrap;
        setBootstrap(next);
        if (next.redirectTo) router.replace(next.redirectTo);
      } catch {
        // Keep the shell and local cart usable; retry after connectivity returns.
      } finally {
        loading = false;
      }
    };

    const retryWhenVisible = () => {
      if (document.visibilityState === "visible") void loadBootstrap();
    };

    void loadBootstrap();
    window.addEventListener("online", loadBootstrap);
    document.addEventListener("visibilitychange", retryWhenVisible);
    return () => {
      disposed = true;
      controller.abort();
      window.removeEventListener("online", loadBootstrap);
      document.removeEventListener("visibilitychange", retryWhenVisible);
    };
  }, [router]);

  const isGuest = bootstrap.snapshot.userId === GUEST_USER_ID;

  return (
    <CustomerStoreProvider snapshot={bootstrap.snapshot}>
      <div data-theme={theme} className="flex min-h-screen flex-col bg-kk-cream text-kk-ink [--kk-nav-h:141px] [--kk-tabbar-h:7.5rem] lg:[--kk-nav-h:73px] lg:[--kk-tabbar-h:0px]">
        <CustomerStaticAssetWorker />
        <CustomerPageFrame
          canSwitchToVendor={bootstrap.canSwitchToVendor}
          isFleetManager={bootstrap.isFleetManager}
        >
          {children}
        </CustomerPageFrame>
        <CustomerBottomNav />
        <MobileAppPrompt key={bootstrap.snapshot.userId} enablePush={!isGuest} />
        <CartFab />
        {cart}
        <CartDrawer />
        <StoreNotice />
      </div>
    </CustomerStoreProvider>
  );
}
