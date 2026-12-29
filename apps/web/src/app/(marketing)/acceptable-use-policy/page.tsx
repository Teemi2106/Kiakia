import type { Metadata } from "next";
import { LegalPage } from "../_components/LegalPage";
import content from "./content.json";

export const metadata: Metadata = { title: "Acceptable Use Policy", description: "KiaKia Acceptable Use Policy.", alternates: { canonical: "/acceptable-use-policy" } };

export default function Page() {
  return <LegalPage title="Acceptable Use Policy" content={content} />;
}
