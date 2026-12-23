import { api } from "@/lib/api/client";
import { ApiError, NetworkError } from "@/lib/api/errors";
import { flightToKml } from "@/lib/flights/kml";
import type { FlightReplay } from "@/types/flights";
import type { TrackedAircraft, TrackedPilot } from "@/types/tracking";

/**
 * One flight as KML (opens in Google Earth). Built here from the replay
 * track rather than proxied: the API's export is a bare LineString with no
 * times, which Google Earth can't replay.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/flights/[id]/kml">,
) {
  const { id } = await params;

  try {
    const { flight, points } = await api.get<FlightReplay>(
      `/v1/tracking/flights/${encodeURIComponent(id)}/replay`,
      { timeout: 60_000 },
    );
    // Names for the description; the file is still useful without them.
    const [aircraft, pilots] = await Promise.all([
      api.get<TrackedAircraft[]>("/v1/aircraft").catch(() => []),
      flight.pilotId
        ? api.get<TrackedPilot[]>("/v1/pilots").catch(() => [])
        : [],
    ]);
    const plane = aircraft.find((item) => item.id === flight.aircraftId);

    const kml = flightToKml({
      flight,
      points,
      aircraftLabel: plane?.registration ?? flight.aircraftId,
      pilotName: pilots.find((item) => item.id === flight.pilotId)?.name ?? null,
    });

    return new Response(kml, {
      headers: {
        "Content-Type": "application/vnd.google-earth.kml+xml; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${id}.kml`)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return new Response(error.message, { status: error.status });
    }
    if (error instanceof NetworkError) {
      return new Response(error.message, { status: 502 });
    }
    throw error;
  }
}
