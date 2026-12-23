import type { Tracker } from "@/types/trackers";

export type PowerInfo = Pick<
  Tracker,
  "powerSource" | "powerVoltage" | "batteryPercent"
>;

/**
 * Trackers wired to the aircraft (e.g. the FMC650) have no battery to speak
 * of: they report 0 %, which reads as an alarm. Their supply voltage (IO66)
 * is what matters instead.
 */
export function isExternallyPowered(tracker: PowerInfo) {
  if (tracker.powerSource) return tracker.powerSource === "aircraft";
  return tracker.batteryPercent === 0 && (tracker.powerVoltage ?? 0) > 0;
}
