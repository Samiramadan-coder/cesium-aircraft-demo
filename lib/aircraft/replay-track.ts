import type { ReplayPoint } from "@/types/flights";
import {
  createAttitudeFilter,
  createGroundStateFilter,
  dropCloseFixes,
  isValidFix,
  smoothAltitudes,
} from "@/lib/aircraft/motion";

/** One recorded point, ready to draw. */
export type ReplaySample = {
  /** Unix ms */
  time: number;
  lat: number;
  lon: number;
  /** Feet AMSL; smoothed in the air, as reported on the ground. */
  altitudeFt: number;
  /** Smoothed, feet per minute; 0 on the ground. */
  climbFpm: number;
  heightAglFt: number;
  speedKt: number;
  onGround: boolean;
  engineOn: boolean;
  /** Degrees; heading held while standing still. */
  heading: number;
  pitch: number;
  roll: number;
  /** First point after more than 10 s without one: not joined to the last. */
  afterGap: boolean;
};

/**
 * A flight's recorded track as the replay draws it, with exactly the rules
 * the live map applies fix by fix (lib/aircraft/motion.ts): fixes without
 * GPS and sub-second duplicates dropped, ground state from speed and height,
 * altitude smoothed in the air, attitude from heading, climb and turn rate.
 */
export function prepareReplayTrack(points: ReplayPoint[]): ReplaySample[] {
  const fixes = dropCloseFixes(
    [...points]
      .sort((a, b) => a.time - b.time)
      .filter((point) => isValidFix(point)),
  );

  const groundState = createGroundStateFilter();
  const onGround = fixes.map((point) =>
    groundState({
      timeMs: point.time,
      speedKt: point.groundSpeedKt,
      heightAglFt: point.heightAglFt,
      reportedOnGround: point.status === "onGround",
    }),
  );
  const smoothed = smoothAltitudes(fixes, (_, index) => onGround[index]);
  const attitude = createAttitudeFilter();

  return fixes.map((point, index) => {
    const { altitudeFt, climbFpm } = smoothed[index];
    const { heading, pitch, roll } = attitude({
      timeMs: point.time,
      speedKt: point.groundSpeedKt,
      headingDeg: point.headingDeg,
      climbFpm,
      onGround: onGround[index],
    });
    return {
      time: point.time,
      lat: point.lat,
      lon: point.lon,
      altitudeFt,
      climbFpm,
      heightAglFt: point.heightAglFt,
      speedKt: point.groundSpeedKt,
      onGround: onGround[index],
      engineOn: point.engineOn,
      heading,
      pitch,
      roll,
      afterGap: point.afterGap ?? false,
    };
  });
}

/** Index of the last sample at or before `time` (0 before the first). */
export function sampleIndexAt(samples: ReplaySample[], time: number) {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (samples[mid].time <= time) low = mid;
    else high = mid - 1;
  }
  return low;
}
