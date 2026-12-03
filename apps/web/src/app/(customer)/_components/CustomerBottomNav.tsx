// app/(auth)/customer/_components/CustomerBottomNav.tsx
"use client";

import { BottomNav, type BottomNavItem } from "@kiakia/ui";
import { ClipboardList, History, Home, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS: readonly BottomNavItem[] = [
  { href: "/home", label: "Home", icon: <Home className="size-5" /> },
  {
    href: "/orders",
    label: "Orders",
    icon: <ClipboardList className="size-5" />,
  },
  {
    href: "/orders/history",
    label: "History",
    icon: <History className="size-5" />,
  },
  { href: "/profile", label: "Profile", icon: <User className="size-5" /> },
];

export function CustomerBottomNav() {
  const pathname = usePathname();

  // `lg`, not `sm`: CustomerTopNav only grows its own destination links at
  // `lg`, so a tablet would otherwise have no way to reach Orders/History.
  return (
    <div className="block lg:hidden">
      <BottomNav
        items={ITEMS}
        activeHref={pathname}
        LinkComponent={Link}
        className="inset-x-6 bottom-[max(1.5rem,env(safe-area-inset-bottom))] h-[72px] overflow-hidden rounded-[22px] border border-white/20 bg-[#24140d] bg-[radial-gradient(ellipse_at_18%_0%,rgba(255,255,255,0.055),transparent_55%),linear-gradient(180deg,#332116_0%,#24140d_58%,#1b0f0b_100%)] px-2 pb-0 shadow-[0_18px_40px_rgba(18,9,5,0.30)]"
        activeBgClassName="kk-liquid-tab"
        activeTextClassName="text-[#FFF7EF]"
        inactiveTextClassName="text-[#FFF7EF]/65"
      />
    </div>
  );
}
