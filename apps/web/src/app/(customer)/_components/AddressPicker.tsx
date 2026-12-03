"use client";

import { MapPin, X } from "lucide-react";
import { useCallback, useRef, useState, type ComponentType } from "react";
import { useCustomerStore } from "@/lib/customer/CustomerStoreProvider";

type AddressPickerDialogProps = { onClose: () => void; onReady: () => void };
type AddressPickerDialogComponent = ComponentType<AddressPickerDialogProps>;

export function AddressPicker({ compact = false }: { compact?: boolean }) {
  const addressLabel = useCustomerStore((state) => state.addressLabel);
  const [open, setOpen] = useState(false);
  const [dialogReady, setDialogReady] = useState(false);
  const [DialogComponent, setDialogComponent] = useState<AddressPickerDialogComponent | null>(null);
  const dialogLoadPromise = useRef<Promise<void> | null>(null);

  const closeDialog = useCallback(() => {
    setOpen(false);
    setDialogReady(false);
  }, []);
  const markDialogReady = useCallback(() => setDialogReady(true), []);

  const loadDialog = useCallback(() => {
    if (DialogComponent || dialogLoadPromise.current) return;
    dialogLoadPromise.current = import("./AddressPickerDialog")
      .then((module) => setDialogComponent(() => module.AddressPickerDialog))
      .catch(() => undefined)
      .finally(() => {
        dialogLoadPromise.current = null;
      });
  }, [DialogComponent]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDialogReady(false);
          setOpen(true);
          loadDialog();
        }}
        className={compact
          ? "flex min-w-0 items-center gap-1.5 text-left"
          : "hidden min-w-0 shrink-0 items-center gap-2 rounded-full border border-kk-line/70 bg-kk-card/70 py-1.5 pl-3 pr-3 transition-colors hover:border-kk-red/40 hover:bg-kk-card lg:flex"}
        title={addressLabel ? `Delivering to ${addressLabel}` : "Set delivery location"}
      >
        <MapPin className="size-4 shrink-0 text-kk-red-ink" />
        <span className="min-w-0 truncate font-inter text-xs font-semibold text-kk-ink">
          {compact ? <>{addressLabel ? "Deliver to " : ""}{addressLabel ?? "Set delivery location"}</> : addressLabel ?? "Set location"}
        </span>
      </button>

      {open && (
        <>
          {!dialogReady && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-kk-ink/55 p-3 backdrop-blur-[3px] sm:p-6">
              <section
                role="dialog"
                aria-modal="true"
                aria-label="Loading delivery location picker"
                className="relative w-full max-w-2xl rounded-[2rem] border border-white/70 bg-kk-card p-8 shadow-2xl"
              >
                <button
                  type="button"
                  onClick={closeDialog}
                  aria-label="Close delivery location picker"
                  className="absolute right-4 top-4 flex size-10 items-center justify-center rounded-full text-kk-cocoa"
                >
                  <X className="size-5" />
                </button>
                <p className="font-inter text-sm text-kk-cocoa">Loading delivery location options…</p>
              </section>
            </div>
          )}
          {DialogComponent && <DialogComponent onClose={closeDialog} onReady={markDialogReady} />}
        </>
      )}
    </>
  );
}
