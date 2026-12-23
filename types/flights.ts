import type { Compliance } from "@/types/engine-flight-hours";
import type { LatLon } from "@/types/tracking";

export type KPIS = {
  avgFlightDurationMin: number;
  complianceRate: number;
  flightsWithViolations: number;
  totalEngineHours: number;
  totalFlightHours: number;
  totalFlights: number;
};

export type FlightEvent = {
  type: string;
  count: number;
};

export type Flight = {
  id: string;
  aircraftId: string;
  aircraftType: string;
  pilotId: string | null;
  /**
   * false while the pilot is only the aircraft's default one, until
   * operations confirm it (ET-25). Older responses leave it out.
   */
  pilotConfirmed?: boolean;
  flightType: string;
  bookingRef: string | null;
  state: string;
  /** Unix epoch, milliseconds */
  engineStartTime: number;
  engineShutdownTime: number | null;
  takeoffTime: number | null;
  landingTime: number | null;
  flightTimeMin: number;
  engineTimeMin: number;
  maxAltitudeFt: number;
  distanceNm: number;
  compliance: Compliance;
  hobbsStart: number;
  hobbsEnd: number;
  events: FlightEvent[];
  route: LatLon[];
};

/** Flight types the API accepts; navigation and test since ET-25. */
export const FLIGHT_TYPES = [
  "training",
  "navigation",
  "checkride",
  "rental",
  "trialFlight",
  "test",
  "groundRun",
] as const;

/** Body of `PATCH /v1/tracking/flights/{flight}`; null pilotId unconfirms the pilot. */
export type CorrectFlightPayload = {
  pilotId?: string | null;
  flightType?: string;
  bookingRef?: string | null;
};

/** Laravel paginator envelope. */
export type Paginated<T> = {
  data: T[];
  meta: {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
    from: number | null;
    to: number | null;
  };
};

export type FlightsSummary = {
  hoursByAircraft: { aircraftId: string; flightHours: number; flights: number }[];
  /** One entry per calendar day ("YYYY-MM-DD"), oldest first. */
  violationsTrend: { date: string; count: number }[];
  topPilots: { pilotId: string; flightHours: number; flights: number }[];
};

export type ReplayPoint = {
  /** Unix epoch, milliseconds */
  time: number;
  lat: number;
  lon: number;
  altitudeFt: number;
  heightAglFt: number;
  groundSpeedKt: number;
  headingDeg: number;
  verticalSpeedFpm: number;
  engineOn: boolean;
  status: string;
  distanceFromOmefNm: number;
  /** More than 10 s since the previous point: don't join the line across. */
  afterGap?: boolean;
};

/** A gap over 10 s between engine start and shutdown. */
export type ReplayGap = {
  /** Epoch ms of the last fix before the gap. */
  from: number;
  /** Epoch ms of the first fix after it. */
  to: number;
  durationSec: number;
  /** gpsLost: reported without a GPS fix; noData: nothing received. */
  reason: "gpsLost" | "noData" | (string & {});
};

export type FlightReplay = {
  flight: Flight;
  points: ReplayPoint[];
  /** Missing at least on older API versions. */
  gaps?: ReplayGap[];
};

export type FlightAlert = {
  id: string;
  type: string;
  severity: "warning" | "critical" | (string & {});
  /** Already localized by the API. */
  title: string;
  zoneId: string | null;
  /** Unix epoch, milliseconds */
  triggeredAt: number;
  endedAt: number | null;
  durationSec: number | null;
  location: string | null;
};

export type FlightEvents = {
  timeline: {
    id: string;
    type: string;
    time: number;
    data: Record<string, unknown>;
  }[];
  alerts: FlightAlert[];
};
