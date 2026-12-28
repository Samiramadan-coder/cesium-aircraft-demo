import { unstable_rethrow } from "next/navigation";
import { AircraftDemo } from "@/components/aircraft/aircraft-demo";
import { api } from "@/lib/api/client";
import { navPageMetadata } from "@/lib/page-metadata";
import {
  toAircraftEvents,
  toAircraftTrail,
  toAircraftUpdates,
  toAirfieldLayout,
  toFlightZones,
  toLiveAlerts,
  toTrackingDirectory,
} from "@/lib/aircraft/live-tracking";
import type { Tracker } from "@/types/trackers";
import type {
  LiveTrackingSnapshot,
  TimelineEvent,
  TrailPoint,
} from "@/types/tracking";

export const generateMetadata = navPageMetadata("live");

/** How far back each aircraft's route is drawn. */
const TRAIL_MINUTES = 60;

/** Trail requests in flight at once. */
const TRAIL_CONCURRENCY = 3;

/** `Promise.all(items.map(fn))`, running at most `limit` at a time. */
async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

/** Extras the map works without: a failure gives the fallback. */
function optional<T>(request: Promise<T>, fallback: T): Promise<T> {
  return request.catch((error) => {
    unstable_rethrow(error);
    console.error("[live] Optional request failed", error);
    return fallback;
  });
}

export default async function AircraftDemoPage() {
  const [snapshot, trackers, timeline] = await Promise.all([
    api.get<LiveTrackingSnapshot>("/v1/tracking/live"),
    // For the tracker model in the info panel.
    optional(api.get<Tracker[]>("/v1/tracking/trackers"), []),
    // Takeoffs, landings, status changes… listed in the info panel.
    optional(api.get<TimelineEvent[]>("/v1/tracking/live/timeline"), []),
  ]);

  // The recent route of the aircraft that need one: those in a flight (drawn
  // on the map) and those with an event inside the window (the events list
  // places it on the route). A parked aircraft's route is never shown, so
  // it isn't fetched. A few at a time, so the page doesn't burst the backend.
  const windowStart = snapshot.serverTime - TRAIL_MINUTES * 60_000;
  const recentlyActive = new Set(
    timeline
      .filter((event) => event.time >= windowStart)
      .map((event) => event.aircraftId),
  );
  const needTrail = snapshot.positions
    .filter(
      (position) =>
        position.flightId || recentlyActive.has(position.aircraftId),
    )
    .map((position) => position.aircraftId);
  const trails = Object.fromEntries(
    await mapWithLimit(needTrail, TRAIL_CONCURRENCY, async (aircraftId) => {
      const points = await optional(
        api.get<TrailPoint[]>(
          `/v1/tracking/live/${encodeURIComponent(aircraftId)}/trail`,
          { query: { minutes: TRAIL_MINUTES } },
        ),
        [],
      );
      return [aircraftId, toAircraftTrail(points)] as const;
    }),
  );

  // Names behind the ids in positions, alerts and realtime messages.
  const directory = toTrackingDirectory(snapshot, trackers);

  const googleMapsApiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  const hasMapKey =
    Boolean(googleMapsApiKey) ||
    Boolean(process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN);

  return (
    <AircraftDemo
      googleMapsApiKey={googleMapsApiKey}
      hasMapKey={hasMapKey}
      initialAircraft={toAircraftUpdates(snapshot, directory)}
      directory={directory}
      trails={trails}
      events={toAircraftEvents(timeline)}
      zones={toFlightZones(snapshot)}
      kpis={snapshot.kpis}
      airfield={toAirfieldLayout(snapshot)}
      alerts={toLiveAlerts(snapshot, directory)}
      signalLossTimeoutSec={snapshot.settings?.signalLossTimeoutSec}
      serverTime={snapshot.serverTime}
    />
  );
}
