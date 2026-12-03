import { getHomeBrowseData } from "@/lib/customer/home-browse";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const state = new URL(request.url).searchParams.get("state");
  const data = await getHomeBrowseData(state);
  if (!data) {
    return Response.json({ error: "Home browse data unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
