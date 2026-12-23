import type { ReplayPoint } from "@/types/flights";

export type FlightPhase =
  | "parked"
  | "taxi"
  | "takeoff"
  | "climb"
  | "cruise"
  | "descent"
  | "landing";

/** Above this height over the ground the aircraft counts as flying, feet. */
const AIRBORNE_AGL_FT = 50;
/** Vertical speed past this, averaged, is a climb or a descent, feet/min. */
const CLIMB_FPM = 300;
/** Vertical speed is averaged over this much either side, so bumps don't flicker the phase. */
const SMOOTH_MS = 8_000;
/** How long before and after leaving the ground counts as the take-off. */
const TAKEOFF_BEFORE_MS = 15_000;
const TAKEOFF_AFTER_MS = 40_000;
/** How long before and after touching down counts as the landing. */
const LANDING_BEFORE_MS = 45_000;
const LANDING_AFTER_MS = 15_000;
/** A phase shorter than this keeps the one before it, so the badge does not flicker. */
const MIN_PHASE_MS = 12_000;
/** Outside the recorded take-off and landing the aircraft is on the ground. */
const RECORDED_SLACK_MS = 10_000;

/**
 * The flight phase at every point. Take-offs and landings are found where
 * the height above the ground crosses AIRBORNE_AGL_FT, so touch-and-goes
 * each get their own; the recorded take-off and landing times bound them.
 */
export function flightPhases(
  points: ReplayPoint[],
  takeoffTime: number | null,
  landingTime: number | null,
): FlightPhase[] {
  const airborne = points.map(
    (point) =>
      point.heightAglFt > AIRBORNE_AGL_FT &&
      (takeoffTime === null || point.time >= takeoffTime - RECORDED_SLACK_MS) &&
      (landingTime === null || point.time <= landingTime + RECORDED_SLACK_MS),
  );

  const takeoffs: number[] = [];
  const landings: number[] = [];
  for (let i = 1; i < points.length; i++) {
    if (airborne[i] && !airborne[i - 1]) takeoffs.push(points[i].time);
    if (!airborne[i] && airborne[i - 1]) landings.push(points[i].time);
  }
  const near = (events: number[], time: number, before: number, after: number) =>
    events.some((at) => time >= at - before && time <= at + after);

  // Vertical speed averaged over a window, with two pointers.
  const smoothFpm: number[] = [];
  let low = 0;
  let high = 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const time = points[i].time;
    while (high < points.length && points[high].time <= time + SMOOTH_MS) {
      sum += points[high].verticalSpeedFpm;
      high++;
    }
    while (points[low].time < time - SMOOTH_MS) {
      sum -= points[low].verticalSpeedFpm;
      low++;
    }
    smoothFpm.push(sum / (high - low));
  }

  const raw = points.map((point, i): FlightPhase => {
    if (!point.engineOn && !airborne[i]) return "parked";
    if (near(takeoffs, point.time, TAKEOFF_BEFORE_MS, TAKEOFF_AFTER_MS)) return "takeoff";
    if (near(landings, point.time, LANDING_BEFORE_MS, LANDING_AFTER_MS)) return "landing";
    if (!airborne[i]) return "taxi";
    if (smoothFpm[i] > CLIMB_FPM) return "climb";
    if (smoothFpm[i] < -CLIMB_FPM) return "descent";
    return "cruise";
  });
  return steady(points, raw);
}

/** Folds phases held for less than MIN_PHASE_MS into the phase before them. Take-off and landing always stay. */
function steady(points: ReplayPoint[], phases: FlightPhase[]) {
  const out = [...phases];
  let start = 0;
  for (let i = 1; i <= out.length; i++) {
    if (i < out.length && phases[i] === phases[start]) continue;
    const end = i < out.length ? points[i].time : points[i - 1].time;
    const phase = phases[start];
    const short = end - points[start].time < MIN_PHASE_MS;
    if (short && start > 0 && phase !== "takeoff" && phase !== "landing") {
      out.fill(out[start - 1], start, i);
    }
    start = i;
  }
  return out;
}

/** Index of the last point at or before `time` (points are oldest first). */
export function pointIndexAt(points: ReplayPoint[], time: number) {
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (points[mid].time <= time) low = mid;
    else high = mid - 1;
  }
  return low;
}
