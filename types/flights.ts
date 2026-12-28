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

export type LandingType = "touchAndGo" | "stopAndGo" | "fullStop";

/** Landings of a flight by type (ET-34). */
export type FlightLandings = {
  /** All landings, including one whose type isn't decided yet. */
  total: number;
  touchAndGo: number;
  stopAndGo: number;
  /** The last landing of a flight included. */
  fullStop: number;
};

/** One take-off to touchdown of a flight (ET-34). */
export type FlightLeg = {
  number: number;
  /** Epoch ms */
  takeoffTime: number;
  /** Epoch ms; null while in the air. */
  touchdownTime: number | null;
  /** The data stopped in the air: the touchdown is the last fix received. */
  touchdownEstimated?: boolean;
  durationMin: number | null;
  maxAltitudeFt: number | null;
  /** Above the aerodrome elevation. */
  maxHeightAglFt: number | null;
  takeoffPosition: LatLon | null;
  touchdownPosition: LatLon | null;
  /** null until the next take-off or the end of the flight decides it. */
  landingType: LandingType | null;
  /** Seconds on the ground before the next leg; null for the last leg. */
  groundTimeSec: number | null;
  /** Lowest ground speed before the next leg; null for the last leg. */
  minGroundSpeedKt: number | null;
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
  /** The data stopped in the air: the landing is the last fix received. */
  landingEstimated?: boolean;
  /** First take-off to last landing; = airTimeMin + groundTimeBetweenLegsMin. */
  flightTimeMin: number;
  // ET-34 (flight legs); optional until every backend sends them
  /** Sum of the leg durations. */
  airTimeMin?: number;
  groundTimeBetweenLegsMin?: number;
  landings?: FlightLandings;
  legs?: FlightLeg[];
  engineTimeMin: number;
  maxAltitudeFt: number;
  distanceNm: number;
  compliance: Compliance;
  hobbsStart: number;
  hobbsEnd: number;
  events: FlightEvent[];
  route: LatLon[];
};

/**
 * Flight types the API uses, for the list filter and the correction form;
 * navigation and test since ET-25.
 */
export const FLIGHT_TYPES = [
  "training",
  "navigation",
  "checkride",
  "rental",
  "trial",
  "test",
  "groundRun",
] as const;
export type FlightType = (typeof FLIGHT_TYPES)[number];

/** Body of `PATCH /v1/tracking/flights/{flight}`; null pilotId unconfirms the pilot. */
export type CorrectFlightPayload = {
  pilotId?: string | null;
  flightType?: FlightType;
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
  /**
   * Found in records uploaded late (after a coverage gap): kept for history
   * and compliance, never sent by SMS/email or pushed live.
   */
  retroactive?: boolean;
  /** Times the limit was crossed in this episode. */
  occurrences?: number;
  /** Worst value past the limit (NM outside, ft above); null for other types. */
  maxExcess?: number | null;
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
