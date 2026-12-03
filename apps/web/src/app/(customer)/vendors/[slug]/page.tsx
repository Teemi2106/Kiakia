// app/(customer)/vendors/[slug]/page.tsx
import type { Metadata } from "next";
import { VendorMenuClient } from "./_components/VendorMenuClient";

export default async function VendorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const [{ slug }, { q }] = await Promise.all([params, searchParams]);
  return (
    <VendorMenuClient slug={slug} initialSearchQuery={q ?? ""} />
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const vendorName = slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

  return {
    title: vendorName ? `${vendorName} menu` : "Vendor menu",
  };
}
