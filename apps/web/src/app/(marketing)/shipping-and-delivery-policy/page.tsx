import type { Metadata } from "next";
import { LegalPage } from "../_components/LegalPage";
import content from "./content.json";

export const metadata: Metadata = { title: "Shipping and Delivery Policy", description: "KiaKia Shipping and Delivery Policy.", alternates: { canonical: "/shipping-and-delivery-policy" } };

export default function Page() {
  return <LegalPage title="Shipping and Delivery Policy" content={content} />;
}
