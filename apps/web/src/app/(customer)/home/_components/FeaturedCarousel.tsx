import { FeaturedItemCard } from "./FeaturedItemCard";
import type { VendorCardVendor } from "./VendorCard";
import { FeaturedItemsRail } from "./FeaturedItemsRail";

export interface FeaturedVendor {
  vendor: VendorCardVendor;
  /** The dish name is the card headline; the vendor name is its subtitle. */
  dishName: string;
  /** A real photo from this vendor's menu. */
  dishImageUrl: string;
}

/**
 * Keep the dish cards on the server and give the small scrolling control only
 * rendered children. This avoids hydrating every card and sending each full
 * vendor row as client-component props.
 */
export function FeaturedCarousel({ items }: { items: readonly FeaturedVendor[] }) {
  if (items.length === 0) return null;

  return (
    <FeaturedItemsRail itemCount={items.length}>
      {items.map(({ vendor, dishName, dishImageUrl }, index) => (
        <FeaturedItemCard
          key={`${vendor.id}-${dishName}`}
          vendor={vendor}
          dishName={dishName}
          dishImageUrl={dishImageUrl}
          fetchPriority={index === 0 ? "high" : undefined}
          className="w-[188px] shrink-0 snap-start sm:w-[232px]"
        />
      ))}
    </FeaturedItemsRail>
  );
}
