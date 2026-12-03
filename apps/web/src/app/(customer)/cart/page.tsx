// app/(customer)/cart/page.tsx
import type { Metadata } from "next";
import CustomerHomePage from "../home/page";

export const metadata: Metadata = { title: "Cart" };

// A direct visit to /cart opens over the normal customer home surface.
export default function CartPage() {
  return <CustomerHomePage />;
}
