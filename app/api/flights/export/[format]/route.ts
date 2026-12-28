import type { NextRequest } from "next/server";
import { proxyDownload } from "@/lib/api/download";
import {
  loadFlightsSearchParams,
  toFlightsQuery,
} from "@/lib/search-params/flights";

const FORMATS: Record<string, string> = {
  csv: "text/csv; charset=utf-8",
  pdf: "application/pdf",
};

/**
 * The flight history export (CSV or PDF) of the filtered list: the page's
 * own query string (range, aircraft, pilot…) is passed on, without the page.
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext<"/api/flights/export/[format]">,
) {
  const { format } = await params;
  if (!Object.hasOwn(FORMATS, format)) {
    return new Response(null, { status: 404 });
  }

  const filters = loadFlightsSearchParams(request.nextUrl.searchParams);
  const query = { ...toFlightsQuery(filters), page: undefined };

  return proxyDownload(
    `/v1/tracking/flights/export.${format}`,
    { filename: `flights.${format}`, contentType: FORMATS[format] },
    query,
  );
}
