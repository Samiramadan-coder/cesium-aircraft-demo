import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";
import { api } from "@/lib/api/client";
import { ApiError, NetworkError } from "@/lib/api/errors";
import type {
  Flight,
  FlightEvents,
  FlightReplay,
  FlightsSummary,
  KPIS,
  Paginated,
} from "@/types/flights";
import type { TrackedZone } from "@/types/tracking";
import type { toFlightsQuery } from "@/lib/search-params/flights";

const flightPath = (id: string) =>
  `/v1/tracking/flights/${encodeURIComponent(id)}`;

type FlightsQuery = ReturnType<typeof toFlightsQuery>;

// The KPI cards and summary charts take the list's filters (not its page),
// so they describe the flights the list shows.
const withoutPage = (query?: FlightsQuery) =>
  query && { ...query, page: undefined };

export const getFlightKpis = (query?: FlightsQuery) =>
  api.get<KPIS>("/v1/tracking/flights/kpis", { query: withoutPage(query) });

export const getFlights = (query?: FlightsQuery) =>
  api.get<Paginated<Flight>>("/v1/tracking/flights", { query });

export const getFlightsSummary = (query?: FlightsQuery) =>
  api.get<FlightsSummary>("/v1/tracking/flights/summary", {
    query: withoutPage(query),
  });

/** The flight and its track. An unknown id renders the route's `not-found`. */
export async function getFlightReplay(id: string) {
  // Long flights have thousands of points (fl-0226: 5,079), which the API
  // can take longer than the default 15 s to build; a timeout or dropped
  // connection is tried once more before the page shows its error.
  const load = () =>
    api.get<FlightReplay>(`${flightPath(id)}/replay`, { timeout: 45_000 });
  try {
    try {
      return await load();
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      return await load();
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}

export const getFlightEvents = (id: string) =>
  api.get<FlightEvents>(`${flightPath(id)}/events`);

/** Every zone. Cached per request: metadata and page share one call. */
export const getZones = cache(() =>
  api.get<TrackedZone[]>("/v1/tracking/zones"),
);

/** The highest ceiling among the active zones: the altitude chart's dashed line. */
export function highestCeilingFt(zones: TrackedZone[]) {
  const ceilings = zones
    .filter((zone) => zone.active)
    .map((zone) => zone.ceilingFt);
  return ceilings.length > 0 ? Math.max(...ceilings) : undefined;
}
