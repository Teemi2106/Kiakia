import type { Metadata } from "next";
import { LegalPage } from "../_components/LegalPage";
import content from "./content.json";

export const metadata: Metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "/privacy" },
  description: "How KiaKia processes and protects personal information.",
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" content={content} />;
}
