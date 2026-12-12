"use client";

import { formatNaira, koboOf } from "@kiakia/domain";
import { Button, cn } from "@kiakia/ui";
import { Minus, Plus, UtensilsCrossed, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MenuItem } from "./types";

export function ItemOptionsSheet({
  item,
  onClose,
  onConfirm,
}: {
  item: MenuItem;
  onClose: () => void;
  onConfirm: (
    selectedOptionIds: readonly string[],
    qty: number,
  ) => void | Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [qty, setQty] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  const totalKobo = useMemo(() => {
    const optionsTotal = item.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => selected.has(o.id))
      .reduce((sum, o) => sum + o.priceDeltaKobo, 0);
    return (item.priceKobo + optionsTotal) * qty;
  }, [item, selected, qty]);

  function toggleOption(
    group: MenuItem["optionGroups"][number],
    optionId: string,
  ) {
    setSelected((prev) => {
      const next = new Set(prev);
      const groupOptionIds = new Set(group.options.map((o) => o.id));

      if (group.maxSelect === 1) {
        // Single-select group: picking one clears any other choice in the same group.
        for (const id of groupOptionIds) next.delete(id);
        next.add(optionId);
        return next;
      }

      if (next.has(optionId)) {
        next.delete(optionId);
        return next;
      }

      const currentInGroup = [...next].filter((id) =>
        groupOptionIds.has(id),
      ).length;
      if (currentInGroup >= group.maxSelect) return prev; // at the cap, ignore
      next.add(optionId);
      return next;
    });
  }

  const missingRequiredGroup = item.optionGroups.find((group) => {
    if (!group.isRequired) return false;
    const chosenInGroup = group.options.filter((o) =>
      selected.has(o.id),
    ).length;
    // A required group must gate on at least one selection even if
    // minSelect itself is 0 - the two fields are set independently on the
    // vendor's menu form, so a group can be marked required with minSelect
    // left at its default. Trusting minSelect alone let a customer confirm
    // an order with no takeaway pack, no spice level, whatever the vendor
    // actually needed to know, silently.
    return chosenInGroup < Math.max(group.minSelect, 1);
  });

  async function handleConfirm() {
    setSubmitting(true);
    try {
      await onConfirm([...selected], qty);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="meal-details-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-x-0 bottom-0 m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-[28px] bg-kk-card p-0 text-kk-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm sm:inset-0 sm:m-auto sm:max-h-[88dvh] sm:max-w-lg sm:rounded-[28px]"
    >
      <div className="max-h-[92dvh] overflow-y-auto sm:max-h-[88dvh]">
        <div className="relative h-56 w-full shrink-0 overflow-hidden bg-kk-fill sm:h-64">
          {item.imageUrl ? (
            <Image
              src={item.imageUrl}
              alt={item.name}
              fill
              sizes="(max-width: 640px) 100vw, 512px"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              <UtensilsCrossed className="size-10 text-kk-cocoa/30" />
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close meal details"
            className="absolute right-4 top-4 flex size-10 items-center justify-center rounded-full bg-kk-card/90 text-kk-ink shadow-sm backdrop-blur-md transition-colors hover:bg-kk-card"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="px-6 pb-6 pt-5 sm:px-7">
          <div>
            <h2 id="meal-details-title" className="font-sora text-2xl font-semibold tracking-tight text-kk-ink">
              {item.name}
            </h2>
            {item.description && (
              <p className="mt-2 text-sm leading-relaxed text-kk-cocoa">
                {item.description}
              </p>
            )}
            <p className="mt-3 font-inter text-lg font-semibold text-kk-red-ink">
              {formatNaira(koboOf(item.priceKobo))}
            </p>
          </div>

          {item.optionGroups.map((group) => (
            <fieldset key={group.id} className="mt-5">
              <div className="flex items-center gap-2">
                <legend className="font-inter text-sm font-semibold text-kk-ink">
                  {group.name}
                </legend>
                {group.isRequired ? (
                  <span className="rounded-full bg-kk-red/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-kk-red-ink">
                    Required
                  </span>
                ) : group.maxSelect > 1 ? (
                  <span className="rounded-full bg-kk-fill px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-kk-cocoa">
                    Select up to {group.maxSelect}
                  </span>
                ) : null}
              </div>
              <div className="mt-2 flex flex-col gap-2">
                {group.options.map((option) => (
                  <label
                    key={option.id}
                    className={cn(
                      "flex items-center justify-between rounded-xl border border-kk-line px-3 py-2 text-sm transition-colors",
                      selected.has(option.id)
                        ? "border-kk-red bg-[rgba(218,53,41,0.05)]"
                        : "hover:border-kk-cocoa/40",
                      !option.isAvailable && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <span className="flex items-center gap-2 text-kk-ink">
                      <input
                        type={group.maxSelect === 1 ? "radio" : "checkbox"}
                        name={group.id}
                        checked={selected.has(option.id)}
                        disabled={!option.isAvailable}
                        onChange={() => toggleOption(group, option.id)}
                        className="accent-kk-red-ink"
                      />
                      {option.name}
                    </span>
                    {option.priceDeltaKobo > 0 && (
                      <span className="text-kk-cocoa">
                        +{formatNaira(koboOf(option.priceDeltaKobo))}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}

          <div className="mt-6 flex items-center justify-between border-t border-kk-hair pt-5">
            <span className="font-inter text-sm font-semibold text-kk-ink">
              Quantity
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1}
                aria-label="Decrease quantity"
                className="flex size-10 items-center justify-center rounded-full border border-kk-line text-kk-ink transition-colors hover:bg-kk-fill disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus className="size-4" />
              </button>
              <span className="w-4 text-center text-sm font-semibold text-kk-ink">
                {qty}
              </span>
              <button
                type="button"
                onClick={() => setQty((q) => q + 1)}
                aria-label="Increase quantity"
                className="flex size-10 items-center justify-center rounded-full border border-kk-line text-kk-ink transition-colors hover:bg-kk-fill"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>

          <Button
            className="mt-5 h-12 w-full rounded-xl bg-kk-red text-base hover:bg-kk-red-hover"
            disabled={!item.isAvailable || Boolean(missingRequiredGroup)}
            loading={submitting}
            onClick={handleConfirm}
          >
            {!item.isAvailable
              ? "Sold out"
              : submitting
              ? "Adding..."
              : `Add to cart · ${formatNaira(koboOf(totalKobo))}`}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
