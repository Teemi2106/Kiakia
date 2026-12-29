import type { Metadata } from "next";
import { LegalPage } from "../_components/LegalPage";
import content from "./content.json";

export const metadata: Metadata = { title: "Returns and Refund Policy", description: "KiaKia Returns and Refund Policy.", alternates: { canonical: "/returns-and-refund-policy" } };

export default function Page() {
  return <LegalPage title="Returns and Refund Policy" content={content} />;
}
