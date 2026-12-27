import type { Metadata } from "next";
import { LegalPage } from "../_components/LegalPage";
import content from "./content.json";

export const metadata: Metadata = {
  title: "Terms and Conditions of Use",
  alternates: { canonical: "/terms" },
  description: "The terms that apply when you use KiaKia.",
};

export default function TermsPage() {
  return <LegalPage title="Terms and Conditions of Use" content={content} />;
}
