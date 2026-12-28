import type { FlightLandings } from "@/types/flights";
import type { TrackedAircraft } from "@/types/tracking";

// ET-34 landing counts are optional until every backend sends them.

// Fleet
export type KPIS = {
  avgUtilizationHours: number;
  dueSoonCount: number;
  overdueCount: number;
  totalEngineHours: number;
  totalFlightHours: number;
  totalFlights: number;
  totalLandings?: number;
};

/**
 * Next service: upcoming within 15 h or 30 days, dueSoon within 5 h or
 * 14 days, overdue past it.
 */
export type ServiceStatus = "onTrack" | "upcoming" | "dueSoon" | "overdue";

export type NextService = {
  daysRemaining: null | number;
  dueDate: null | string;
  hoursRemaining: number;
  hoursSinceService: number;
  intervalHours: number;
  intervalMonths: null | number;
  lastServiceDate: null | string;
  lastServiceHours: number;
  nextDueHours: number;
  status: ServiceStatus;
  type: string;
};

export type AirCraft = {
  aircraftId: string;
  flights: number;
  landings?: FlightLandings;
  hoursRemaining: null | number;
  hoursSinceService: null | number;
  lastServiceHours: null | number;
  lifetimeHours: number;
  nextDueHours: null | number;
  nextService: null | NextService;
  periodEngineHours: number;
  periodFlightHours: number;
  status: ServiceStatus;
};

// GET /v1/tracking/hours/fleet
export type FleetHours = {
  kpis: KPIS;
  aircraft: AirCraft[];
};

/** Fleet hours merged with the aircraft's profile from `/v1/aircraft`. */
export type FleetAircraft = AirCraft & {
  profile: TrackedAircraft | null;
};

// Aircraft details — GET /v1/tracking/hours/aircraft/{id}
export type UtilizationDay = {
  date: string;
  engineHours: number;
  flightHours: number;
};

// TODO: "warnings" comes from the design; only the other two seen from the API so far.
export type Compliance = "compliant" | "warnings" | "violation";

export type FlightLogEntry = {
  flightId: string;
  aircraftId: string;
  pilotId: string | null;
  takeoffTime: number;
  flightType: string;
  hobbsStart: number;
  hobbsEnd: number;
  flightTimeMin: number;
  engineTimeMin: number;
  landings?: FlightLandings;
  compliance: Compliance;
};

export type AircraftHoursDetails = {
  aircraftId: string;
  overview: {
    lifetimeHours: number;
    periodFlightHours: number;
    periodEngineHours: number;
    flights: number;
    landings?: FlightLandings;
    nextService: NextService | null;
    status: ServiceStatus;
  };
  utilization: UtilizationDay[];
  schedule: NextService[];
  maintenanceHistory: unknown[];
  flightLog: FlightLogEntry[];
};

// Pilots
// GET /v1/tracking/hours/pilots
export type PilotHours = {
  pilotId: string;
  flights: number;
  landings?: FlightLandings;
  flightHours: number;
  engineHours: number;
  lastFlightAt: number | null;
  aircraftIds: string[];
};

// Daily Logs
// GET /v1/tracking/hours/daily-log — same shape as an aircraft's flight log
export type DailyLogEntry = FlightLogEntry;

// Maintenance
// POST /v1/tracking/maintenance
export type MaintenanceRecordPayload = {
  aircraftId: string;
  type: string;
  hoursAtService: number;
  /** YYYY-MM-DD */
  completedDate: string;
  engineer: string;
  notes: string | null;
};

/** An aircraft as offered in the "Log maintenance" dialog. */
export type MaintenanceAircraftOption = {
  id: string;
  registration: string;
  name: string | null;
  /** Hobbs reading the service is logged at */
  lifetimeHours: number;
};

// GET /v1/tracking/maintenance
export type MaintenanceRecord = MaintenanceRecordPayload & {
  id: string;
};
