// app/(customer)/cart/_components/CartDrawer.tsx
"use client";

import dynamic from "next/dynamic";
import { X } from "lucide-react";
import { useCustomerStore } from "@/lib/customer/CustomerStoreProvider";

const CartPanels = dynamic(
  () => import("./CartPanels").then((module) => module.CartPanels),
  {
    loading: () => (
      <div
        role="status"
        className="fixed inset-y-0 right-0 z-50 flex w-full items-center justify-center bg-kk-card text-sm text-kk-cocoa md:w-[420px]"
      >
        Loading your cart…
      </div>
    ),
    ssr: false,
  },
);

export function CartDrawer() {
  const isOpen = useCustomerStore((s) => s.cartOpen);
  const setCartOpen = useCustomerStore((s) => s.setCartOpen);
  const isEmpty = useCustomerStore((s) => s.lines.length === 0);

  if (!isOpen) return null;

  const onClose = () => setCartOpen(false);

  // Empty cart state
  if (isEmpty) {
    return (
      <>
        <div className="fixed inset-0 z-40 bg-black/50" onClick={onClose} />
        <div className="fixed right-0 top-0 z-50 flex h-full w-[420px] flex-col bg-kk-card shadow-[0_25px_50px_-12px_rgba(0,0,0,0.25)] md:block hidden">
          <div className="flex items-center justify-between border-b border-kk-hair-soft px-6 py-5">
            <h2 className="font-sora text-2xl font-semibold text-kk-ink">
              Your Cart
            </h2>
            <button
              onClick={onClose}
              className="rounded-full p-2 hover:bg-black/5"
            >
              <X className="size-4 text-kk-cocoa" />
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center p-6">
            <p className="text-center text-kk-cocoa">Your cart is empty</p>
          </div>
        </div>
        {/* Mobile empty state */}
        <div className="fixed inset-0 z-50 flex flex-col bg-kk-cream md:hidden">
          <div className="flex items-center justify-between border-b border-kk-hair-soft px-4 py-4">
            <h2 className="font-sora text-2xl font-semibold text-kk-ink">
              Your Cart
            </h2>
            <button
              onClick={onClose}
              className="rounded-full p-2 hover:bg-black/5"
            >
              <X className="size-4 text-kk-cocoa" />
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center p-6">
            <p className="text-center text-kk-cocoa">Your cart is empty</p>
          </div>
        </div>
      </>
    );
  }

  return <CartPanels onClose={onClose} />;
}
