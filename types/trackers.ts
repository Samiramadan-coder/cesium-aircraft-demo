export type TrackerStatus = "online" | "offline" | "notInstalled";

// GET /v1/tracking/trackers (list) — the details endpoint returns the same
// shape plus `connectionEvents`.
export type Tracker = {
  id: string;
  aircraftId: string | null;
  traccarDeviceId: number | null;
  /** e.g. "Teltonika FMC650" */
  model: string;
  imei: string;
  serial: string | null;
  /** SIM operator, e.g. "e&", "du" */
  sim: string | null;
  simNumber: string | null;
  apn: string | null;
  firmware: string | null;
  firmwareLatest: string | null;
  status: TrackerStatus;
  /** Seconds since the last report */
  lastSeenSec: number | null;
  /** ISO date */
  lastSeenAt: string | null;

  // Live status
  /** 0–100 */
  signalStrength: number | null;
  /** 0–100 */
  batteryPercent: number | null;
  /** "aircraft" | "internal" */
  powerSource: string | null;
  /** Volts */
  powerVoltage: number | null;
  /** "ignition" | "motion" | "voltage" | "voltageOrAirborne" */
  engineInput: string | null;
  /** Volts: above it the alternator charges (engine on); ET-20 */
  engineVoltageThreshold?: number | null;
  /** Engine off after this long without evidence; ET-20 */
  engineOffDelaySec?: number | null;
  engineOn: boolean | null;
  gpsSatellites: number | null;
  gpsAccuracyM: number | null;
  lastPosition: { lat: number; lon: number } | null;

  // Installation
  /** ISO date */
  installedAt: string | null;
  installedBy: string | null;

  // Configuration
  serverAddress: string | null;
  serverPort: number | null;
  reportingIntervalFlightSec: number | null;
  reportingIntervalGroundSec: number | null;
  angleTriggerDeg: number | null;
  distanceTriggerM: number | null;
};

// Seen in real data: { id: "848", timestamp: 1798553137920, type: "disconnected" }.
export type ConnectionEvent = {
  id: string;
  type: "connected" | "disconnected";
  /** Epoch ms. */
  timestamp: number;
};

// GET /v1/tracking/trackers/{tracker}
export type TrackerDetails = Tracker & {
  connectionEvents: ConnectionEvent[];
};

// GET /v1/tracking/trackers/kpis
export type KPIS = {
  avgBattery: number;
  avgSignal: number;
  firmwareOutdated: number;
  notInstalled: number;
  offline: number;
  online: number;
  total: number;
};

// GET /v1/tracking/trackers/{tracker}/health — one point per hour, last 24h
export type HealthPoint = {
  hoursAgo: number;
  /** 0–100 */
  signalStrength: number | null;
  /** 0–100 */
  batteryPercent: number | null;
};

// GET /v1/firmware-versions — the latest release per tracker model
export type FirmwareVersion = {
  id: string;
  model: string;
  latestVersion: string;
};

// POST /v1/tracking/trackers
export type TrackerPayload = {
  imei: string;
  model: string;
  serial: string;
  /** SIM operator, e.g. "du" */
  sim: string;
  simNumber: string;
  apn: string;
  powerSource: string;
  engineInput: string;
  /** Voltage-based engine inputs only (ET-20). */
  engineVoltageThreshold?: number;
  engineOffDelaySec?: number;
  installedBy: string;
  registerInTraccar: boolean;
};

/**
 * A command sent to the device through Traccar (test-ping, restart,
 * firmware/check). The device answers later: poll
 * `GET /v1/tracking/trackers/{tracker}/commands/{command}` while pending.
 */
export type TrackerCommand = {
  id: string;
  trackerId: string;
  type: string;
  status: "pending" | "responded" | "failed";
  /** Epoch ms */
  sentAt: number;
  respondedAt: number | string | null;
  /** Round trip, once responded */
  rttMs: number | null;
  /** The device's raw reply */
  result: string | null;
};

/** The outcome of a firmware check: the command, then the tracker re-read. */
export type FirmwareCheck = {
  command: TrackerCommand;
  /** Installed version, updated by the backend when the reply arrives. */
  currentVersion: string | null;
  /** From the firmware catalogue; null when none is set for the model. */
  latestVersion: string | null;
};

// POST /v1/tracking/trackers/{tracker}/link
export type TrackerLinkPayload = {
  aircraftId: string;
  installedBy: string;
};

// POST /v1/firmware-versions
export type FirmwareVersionPayload = {
  model: string;
  latestVersion: string;
};
