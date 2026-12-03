import { getPublicVendorMenu } from "@/lib/customer/vendor-menu";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const data = await getPublicVendorMenu(slug);
  if (!data) {
    return Response.json({ error: "Vendor menu unavailable" }, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
