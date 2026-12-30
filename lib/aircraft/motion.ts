/**
 * How a tracked aircraft is made to move like the real one, shared by the
 * live map and the flight replay so both show the same thing. Plain numbers
 * only (no Cesium): which fixes to use, whether the aircraft is on the
 * ground, smoothed height and climb rate, and its attitude.
 */

export const KNOTS_TO_MPS = 0.514444;
export const FPM_TO_MPS = 0.00508;
const GRAVITY = 9.81;

/**
 * The tracker sends an extra record on movement / angle events (Teltonika
 * event 240) 0.02–0.4 s after the periodic one. Fixes closer than this to
 * the previous one are dropped: they only make the curve stutter.
 */
export const MIN_FIX_INTERVAL_MS = 800;

/** Below this ground speed the reported heading is noise; keep the last one. */
export const MIN_HEADING_SPEED_KT = 3;

/**
 * Drawn on the ground only below this speed and height above the aerodrome,
 * whatever the backend status says: it flips to airborne at 30 kt while
 * still rolling, and back 50–60 s after touchdown.
 */
export const GROUND_MAX_SPEED_KT = 40;
export const GROUND_MAX_AGL_FT = 15;
/**
 * Faster than that, the takeoff and landing rolls still count as on the
 * ground while this close to it, so the wheels stay on the runway until
 * the real lift-off and from the real touchdown. Above GPS noise near the
 * ground (1 m steps), below the height reached a second after lift-off.
 */
export const GROUND_ROLL_MAX_AGL_FT = 8;
/**
 * Standing still with the backend saying "on the ground" is on the ground
 * at any height: a parked aircraft's GPS altitude drifts (15 ft above the
 * aerodrome was seen), and a plane cannot fly at walking pace.
 */
export const STATIONARY_MAX_SPEED_KT = 5;
/** A change of ground state must last this long to count (data time). */
export const GROUND_STATE_HOLD_MS = 1_000;

/** Wings bank only in the air above this speed; level when slower. */
export const BANK_MIN_SPEED_KT = 40;

/** Height and climb rate are smoothed over this window. */
export const SMOOTHING_WINDOW_MS = 4_000;
/**
 * GPS altitude has glitches (up to 45 ft in 1 s, 14 jumps of >10 m within
 * 1.5 s on 22 Dec): a step faster than this, feet per second, is cut back.
 */
const MAX_VERTICAL_RATE_FT_S = 25;

export const MAX_PITCH_DEG = 20;
export const MAX_ROLL_DEG = 40;
/** How fast the drawn attitude may change, degrees per second. */
const MAX_PITCH_RATE_DEG_S = 4;
const MAX_ROLL_RATE_DEG_S = 15;

/** Fixes further apart than this are not joined up (signal lost), seconds. */
export const MAX_GAP_S = 120;

const toRadians = (deg: number) => (deg * Math.PI) / 180;
const toDegrees = (rad: number) => (rad * 180) / Math.PI;
const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export type FixQuality = { altitudeFt: number };

/**
 * Whether a fix can be used for position. The backend already drops fixes
 * without a real GPS fix (ET-21); this is a last guard: without GNSS the
 * tracker reports altitude 0 and the last lat/lon, which would drop the
 * aircraft to sea level. The aerodrome is at 907 ft, so 0 or less is never
 * real here.
 */
export function isValidFix(fix: FixQuality) {
  return fix.altitudeFt > 0;
}

/** Keeps fixes at least MIN_FIX_INTERVAL_MS apart (and in time order). */
export function dropCloseFixes<T extends { time: number }>(points: T[]) {
  const kept: T[] = [];
  for (const point of points) {
    const previous = kept.at(-1);
    if (previous && point.time - previous.time < MIN_FIX_INTERVAL_MS) continue;
    kept.push(point);
  }
  return kept;
}

/** Ground / air as drawn, from speed and height, held against flicker. */
export function createGroundStateFilter() {
  let state: boolean | undefined;
  let changingSince: number | undefined;

  return function onGround(input: {
    timeMs: number;
    speedKt: number;
    /** Height above the aerodrome; undefined when unknown. */
    heightAglFt: number | null | undefined;
    /** The backend status: used when the height is unknown or the aircraft stands still. */
    reportedOnGround: boolean;
  }) {
    const slow = input.speedKt < GROUND_MAX_SPEED_KT;
    const agl = input.heightAglFt;
    const raw =
      agl == null
        ? slow && input.reportedOnGround
        : (input.speedKt < STATIONARY_MAX_SPEED_KT && input.reportedOnGround) ||
          (slow && agl < GROUND_MAX_AGL_FT) ||
          agl < GROUND_ROLL_MAX_AGL_FT;

    if (state === undefined || raw === state) {
      state = raw;
      changingSince = undefined;
      return state;
    }
    changingSince ??= input.timeMs;
    if (input.timeMs - changingSince >= GROUND_STATE_HOLD_MS) {
      state = raw;
      changingSince = undefined;
    }
    return state;
  };
}

type Sample = { timeMs: number; value: number };

/** Least-squares line through samples, evaluated at `atMs`: value and slope per second. */
function fitLine(samples: Sample[], atMs: number) {
  const n = samples.length;
  if (n === 1) return { value: samples[0].value, slope: 0 };
  let sumT = 0;
  let sumV = 0;
  for (const s of samples) {
    sumT += (s.timeMs - atMs) / 1000;
    sumV += s.value;
  }
  const meanT = sumT / n;
  const meanV = sumV / n;
  let num = 0;
  let den = 0;
  for (const s of samples) {
    const t = (s.timeMs - atMs) / 1000 - meanT;
    num += t * (s.value - meanV);
    den += t * t;
  }
  const slope = den > 1e-9 ? num / den : 0;
  // Line evaluated at t = 0 (atMs).
  return { value: meanV - slope * meanT, slope };
}

/**
 * Smooths altitude as fixes arrive (live): a straight line fitted to the
 * last SMOOTHING_WINDOW_MS, which removes GPS's 1 m steps without lagging
 * behind a steady climb or descent. Its slope is the climb rate. Steps
 * faster than any real climb are cut back first.
 */
export function createAltitudeSmoother() {
  let samples: Sample[] = [];

  return {
    /** Feet AMSL and feet per minute at `timeMs`, after adding this fix. */
    add(timeMs: number, altitudeFt: number) {
      const last = samples.at(-1);
      if (last && timeMs - last.timeMs > MAX_GAP_S * 1000) samples = [];
      const previous = samples.length > 0 ? fitLine(samples, timeMs) : null;
      let value = altitudeFt;
      if (previous && last) {
        const dt = (timeMs - last.timeMs) / 1000;
        const limit = MAX_VERTICAL_RATE_FT_S * dt + 5;
        value = clamp(value, previous.value - limit, previous.value + limit);
      }
      samples.push({ timeMs, value });
      samples = samples.filter((s) => timeMs - s.timeMs <= SMOOTHING_WINDOW_MS);
      const fit = fitLine(samples, timeMs);
      return { altitudeFt: fit.value, climbFpm: fit.slope * 60 };
    },
    /** Forget the history (on the ground, or after a signal gap). */
    reset() {
      samples = [];
    },
  };
}

/**
 * The same smoothing over a whole recorded track (replay): each point gets
 * a line fitted to the fixes within half a window on either side, so there
 * is no lag at all. Points `skip` returns true for (on the ground) are left
 * as they are and not used.
 */
export function smoothAltitudes<T extends { time: number; altitudeFt: number }>(
  points: T[],
  skip: (point: T, index: number) => boolean,
) {
  const half = SMOOTHING_WINDOW_MS / 2;
  // Glitches cut back first, in order, as live does.
  const cleaned = points.map((p) => p.altitudeFt);
  for (let i = 1; i < points.length; i++) {
    const dt = (points[i].time - points[i - 1].time) / 1000;
    if (dt > MAX_GAP_S) continue;
    const limit = MAX_VERTICAL_RATE_FT_S * dt + 5;
    cleaned[i] = clamp(cleaned[i], cleaned[i - 1] - limit, cleaned[i - 1] + limit);
  }

  let from = 0;
  let to = 0;
  return points.map((point, i) => {
    if (skip(point, i)) return { altitudeFt: point.altitudeFt, climbFpm: 0 };
    while (points[from].time < point.time - half) from++;
    while (to < points.length - 1 && points[to + 1].time <= point.time + half) to++;
    const window: Sample[] = [];
    for (let j = from; j <= to; j++) {
      if (!skip(points[j], j)) window.push({ timeMs: points[j].time, value: cleaned[j] });
    }
    const fit = fitLine(window, point.time);
    return { altitudeFt: fit.value, climbFpm: fit.slope * 60 };
  });
}

export type Attitude = {
  /** Degrees clockwise from north. */
  heading: number;
  /** Degrees, nose up positive. */
  pitch: number;
  /** Degrees, right wing down positive. */
  roll: number;
};

/**
 * Attitude from what the tracker reports, fix by fix. It only sends a
 * heading, so the nose follows the (smoothed) climb angle and the wings bank
 * with the turn rate, as a real aircraft's do; on the ground it sits level,
 * and the heading is held while standing still. Changes are eased so one
 * noisy fix doesn't flick the model.
 */
export function createAttitudeFilter() {
  let last: (Attitude & { timeMs: number }) | undefined;

  return function attitude(input: {
    timeMs: number;
    speedKt: number;
    headingDeg: number;
    climbFpm: number;
    onGround: boolean;
  }): Attitude {
    const dt = last ? (input.timeMs - last.timeMs) / 1000 : 0;
    const continues = last !== undefined && dt > 0 && dt <= MAX_GAP_S;
    const speedMps = input.speedKt * KNOTS_TO_MPS;
    const moving = input.speedKt >= MIN_HEADING_SPEED_KT;
    const heading =
      moving || !last ? input.headingDeg : last.heading;
    const airborne = !input.onGround && moving;

    let pitch = airborne
      ? toDegrees(Math.atan2(input.climbFpm * FPM_TO_MPS, speedMps))
      : 0;
    let roll = 0;
    if (airborne && input.speedKt > BANK_MIN_SPEED_KT && continues && last) {
      // Shortest way round: 350° -> 10° is a 20° right turn.
      const turn = ((heading - last.heading + 540) % 360) - 180;
      const turnRate = toRadians(turn / dt);
      roll = toDegrees(Math.atan((speedMps * turnRate) / GRAVITY));
      roll = (roll + last.roll) / 2;
    }
    pitch = clamp(pitch, -MAX_PITCH_DEG, MAX_PITCH_DEG);
    roll = clamp(roll, -MAX_ROLL_DEG, MAX_ROLL_DEG);

    if (continues && last) {
      const pitchStep = MAX_PITCH_RATE_DEG_S * dt;
      const rollStep = MAX_ROLL_RATE_DEG_S * dt;
      pitch = clamp(pitch, last.pitch - pitchStep, last.pitch + pitchStep);
      roll = clamp(roll, last.roll - rollStep, last.roll + rollStep);
    }

    last = { timeMs: input.timeMs, heading, pitch, roll };
    return { heading, pitch, roll };
  };
}

/**
 * Horizontal speed for the curve through a fix, meters per second: the
 * reported speed, capped by how far the aircraft actually went since the
 * previous fix, so sparse or noisy reports can't make the curve overshoot
 * or loop. 0 when standing still.
 */
export function curveSpeedMps(
  speedKt: number,
  coveredM: number | undefined,
  dtS: number | undefined,
) {
  if (speedKt < MIN_HEADING_SPEED_KT) return 0;
  const reported = speedKt * KNOTS_TO_MPS;
  if (coveredM === undefined || !dtS || dtS <= 0 || dtS > MAX_GAP_S) {
    return reported;
  }
  return Math.min(reported, (coveredM / dtS) * 1.5 + 1);
}
