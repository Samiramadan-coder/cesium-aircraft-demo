import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import DetailsHeader from "@/components/flights/details/details-header";
import DetailsSidebar from "@/components/flights/details/details-sidebar";
import ReplayPlayer from "@/components/flights/details/replay-player";
import ZoneEvents from "@/components/flights/details/zone-events";
import { routing } from "@/i18n/routing";
import { api } from "@/lib/api/client";
import {
  aerodromeToAirfieldLayout,
  toActiveFlightZones,
} from "@/lib/aircraft/live-tracking";
import { aircraftModelUrl } from "@/lib/aircraft/model-url";
import { getAircraftProfiles, getPilots } from "@/lib/data/engine-hours";
import {
  getFlightEvents,
  getFlightReplay,
  highestCeilingFt,
} from "@/lib/data/flights";
import { getZones } from "@/lib/data/zones";
import type { FlightEvents } from "@/types/flights";
import type { Aerodrome } from "@/types/tracking";

type Props = { params: Promise<{ locale: string; id: string }> };

/**
 * Extras the page works without: a failure gives the fallback instead of
 * failing the whole page. (A failed request here used to crash the flight
 * page with React error #441, "an error occurred in the Server Components
 * render", until reloaded.)
 */
function optional<T>(request: Promise<T>, fallback: T): Promise<T> {
  return request.catch((error) => {
    unstable_rethrow(error);
    console.error("[flight] Optional request failed", error);
    return fallback;
  });
}

const NO_EVENTS: FlightEvents = { timeline: [], alerts: [] };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "Flights.details" });
  return { title: t("title", { id: id.toUpperCase() }) };
}

export default async function Page({ params }: Props) {
  const { id } = await params;

  const [{ flight, points, gaps }, events, zones, aircraft, pilots, aerodrome] =
    await Promise.all([
      getFlightReplay(id),
      optional(getFlightEvents(id), NO_EVENTS),
      optional(getZones(), []),
      optional(getAircraftProfiles(), []),
      optional(getPilots(), []),
      optional(api.get<Aerodrome>("/v1/aerodrome"), null),
    ]);

  const plane = aircraft.find((item) => item.id === flight.aircraftId);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <DetailsHeader flight={flight} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ReplayPlayer
          points={points}
          zones={toActiveFlightZones(zones)}
          alerts={events.alerts}
          takeoffTime={flight.takeoffTime}
          landingTime={flight.landingTime}
          ceilingFt={highestCeilingFt(zones)}
          googleMapsApiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY}
          airfield={aerodromeToAirfieldLayout(aerodrome)}
          // A .glb "photo" is the aircraft's 3D model, as on the live map.
          modelUrl={aircraftModelUrl(plane)}
          callsign={plane?.registration ?? flight.aircraftId}
          gaps={gaps}
        />

        <DetailsSidebar
          flight={flight}
          aircraft={plane}
          pilot={pilots.find((item) => item.id === flight.pilotId)}
          pilots={pilots}
        />
      </div>

      <ZoneEvents alerts={events.alerts} />
    </div>
  );
}
