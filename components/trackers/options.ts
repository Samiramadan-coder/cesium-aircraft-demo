// TODO: confirm these lists with the backend (or load them from the API).
export const TRACKER_MODELS = ["Teltonika FMC650", "Teltonika FMC234"] as const;

/**
 * A SIM operator's name kept left-to-right: in Arabic "e&" read as "&e".
 * Unicode isolates, so it works in plain strings (select items) too.
 */
export const simLabel = (sim: string) => `\u2066${sim}\u2069`;

/** SIM operators and their default APN. */
export const SIM_CARRIERS = [
  { value: "e&", apn: "etisalat.ae" },
  { value: "du", apn: "du.internet" },
] as const;

// Match the keys in `Trackers.options.powerSources` / `engineInputs`.
export const POWER_SOURCES = ["internal", "aircraft"] as const;
export const ENGINE_INPUTS = [
  "motion",
  "ignition",
  "voltage",
  "voltageOrAirborne",
] as const;

/** Engine inputs that judge the engine by the power voltage (ET-20). */
export const VOLTAGE_ENGINE_INPUTS: readonly string[] = [
  "voltage",
  "voltageOrAirborne",
];

/** The API's defaults for the voltage-based engine detection. */
export const DEFAULT_ENGINE_VOLTAGE_THRESHOLD = 12.6;
export const DEFAULT_ENGINE_OFF_DELAY_SEC = 300;
