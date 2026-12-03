"use client";

import { useId, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { HorizontalScrollIndicators } from "../../_components/HorizontalScrollIndicators";

/** The only hydrated part of the featured rail is its scroll control. */
export function FeaturedItemsRail({
  children,
  itemCount,
}: {
  children: ReactNode;
  itemCount: number;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const railId = `featured-dishes-rail-${useId()}`;

  function scrollByAmount(direction: 1 | -1) {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollBy({ left: direction * scroller.clientWidth * 0.8, behavior: "smooth" });
  }

  return (
    <div className="group/carousel relative">
      <div
        ref={scrollerRef}
        id={railId}
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      <HorizontalScrollIndicators targetId={railId} />

      {itemCount > 2 && (
        <>
          <CarouselButton direction={-1} onClick={() => scrollByAmount(-1)} />
          <CarouselButton direction={1} onClick={() => scrollByAmount(1)} />
        </>
      )}
    </div>
  );
}

function CarouselButton({ direction, onClick }: { direction: 1 | -1; onClick: () => void }) {
  const isNext = direction === 1;
  const Icon = isNext ? ChevronRight : ChevronLeft;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isNext ? "Scroll featured right" : "Scroll featured left"}
      className={`absolute top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full border border-kk-line/70 bg-kk-card/95 shadow-[0_10px_24px_-10px_rgba(28,27,27,0.45)] backdrop-blur transition-all duration-300 hover:border-kk-red/40 hover:text-kk-red-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kk-red/45 sm:flex sm:opacity-0 sm:group-hover/carousel:opacity-100 sm:focus-visible:opacity-100 ${
        isNext ? "-right-3" : "-left-3"
      }`}
    >
      <Icon className="size-5 text-kk-ink" />
    </button>
  );
}
