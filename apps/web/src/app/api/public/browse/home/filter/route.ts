import { getPublicHomeBrowseFilter } from "@/lib/customer/home-browse-filtered";
import { parseHomeBrowseFilterParams } from "@/lib/customer/home-browse-filter-params";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = parseHomeBrowseFilterParams(new URL(request.url).searchParams);
  if (!parsed.success) {
    return Response.json({ error: "Invalid public browse filters" }, {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const data = await getPublicHomeBrowseFilter(parsed.data);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Home browse results unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
