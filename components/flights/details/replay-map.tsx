"use client";

import { useEffect, useRef, useState } from "react";
import type * as CesiumModule from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import {
  type Cesium,
  FEET_TO_METERS,
  createViewer,
  loadCesium,
} from "@/lib/aircraft/cesium";
import { groundedModelUrl } from "@/lib/aircraft/glb-ground";
import {
  MEASURED_GROUND_CLEARANCE_M,
  type GroundModel,
  createGroundModel,
  northWestUpFrame,
  velocityVector,
  hermiteVelocity,
} from "@/lib/aircraft/ground";
import {
  DEFAULT_AIRCRAFT_MODEL_URL,
  PROPELLER_NODE,
  modelSettingsFor,
} from "@/lib/aircraft/model-settings";
import { FPM_TO_MPS, MAX_GAP_S, curveSpeedMps } from "@/lib/aircraft/motion";
import {
  type ReplaySample,
  prepareReplayTrack,
  sampleIndexAt,
} from "@/lib/aircraft/replay-track";
import { zoneLabelPoint, zoneOutlineContains } from "@/lib/aircraft/zones";
import { attachSceneLighting } from "@/lib/aircraft/lighting";
import { addModelLights, loadModelPoints, type ModelPoints } from "@/lib/aircraft/model-lights";
import { cachedTextImage, type TextImage } from "@/lib/aircraft/text-image";
import type { AirfieldLayout, FlightZone } from "@/types/aircraft";
import type { ReplayGap, ReplayPoint } from "@/types/flights";

export type ReplayCamera = "follow" | "overview" | "topDown";

export type ReplayMapApi = {
  /** Jumps the replay to `time` (Unix ms). */
  seek: (time: number) => void;
};

/** How often the current time is reported to React while playing. */
const TICK_INTERVAL_MS = 100;

// Follow camera: starting distance and downward tilt behind the aircraft,
// and the zoom range the user can scroll within.
const CHASE_RANGE_M = 100;
const CHASE_PITCH_DEG = -22;
const CHASE_MIN_RANGE_M = 40;
const CHASE_MAX_RANGE_M = 5000;
/** Share of the remaining heading change applied per frame (0–1). */
const CHASE_SMOOTHING = 0.06;

/** Propeller turn rate while the engine runs, radians per second. */
const PROPELLER_RAD_PER_S = 14;
/** Across a gap longer than this distance the aircraft faces its way. */
const GAP_TURN_MIN_DISTANCE_M = 20;
/** Time to turn to / from the direction across a gap, seconds. */
const GAP_TURN_S = 4;

/** Initial compass bearing from one point to another, degrees. */
function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = Math.PI / 180;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2 * toRad);
  const x =
    Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
    Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos(dLon);
  return ((Math.atan2(y, x) / toRad) + 360) % 360;
}

/** Zone fill opacity: normally, with the camera next to it, inside it. */
const ZONE_FILL_ALPHA = { normal: 0.18, near: 0.08, inside: 0.03 };
/** "Next to" a zone, meters from its edge, floor or ceiling. */
const ZONE_NEAR_M = 300;
/** The follow camera holds the aircraft above this far below the ground. */
const CHASE_MAX_BELOW_GROUND_M = 20;
/** Frames in a row with the 3D world loaded before the view is shown. */
const LOADED_FRAMES = 10;
/** The view is shown after this long even if the 3D world is still loading. */
const LOAD_TIMEOUT_MS = 12_000;

/** The line down to the ground is drawn above this height. */
const DROP_LINE_MIN_AGL_FT = 15;

const COLORS = {
  /** Flown part: in the air, and rolling / taxiing on the ground. */
  trail: "#e3a55a",
  trailGround: "#a3a3a3",
  route: "#ffffff",
  takeoff: "#22c55e",
  landing: "#f59e0b",
  /** Straight line across a gap in the data. */
  gapNoData: "#a3a3a3",
  gapGpsLost: "#fbbf24",
};

const feet = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

type ReplaySceneInput = {
  points: ReplayPoint[];
  zones: FlightZone[];
  airfield: AirfieldLayout | null;
  modelUrl: string | undefined;
  /** Shown on the aircraft, e.g. "A6-EFA". */
  callsign: string;
  takeoffTime: number | null;
  landingTime: number | null;
  /** Periods without fixes, shown on the aircraft while replayed. */
  gaps: ReplayGap[];
  labels: ReplayMapLabels;
};

/** Text the replay draws on the aircraft, in the page language. */
export type ReplayMapLabels = {
  gpsLost: string;
  noData: string;
  loading: string;
  /** A gap's length, e.g. "4 min". */
  gapDuration: (seconds: number) => string;
};

/** Ground points measured this far apart along the track, meters; the
 * ones between are interpolated (the surface is smooth over that). */
const GROUND_ANCHOR_SPACING_M = 15;
/** Measured per call: each point costs ~70 ms in the 3D tiles. */
const GROUND_BATCH = 8;
/** Tries per point: the first ones can come back empty while the 3D tiles
 * are still loading. */
const GROUND_TRIES = 4;
const GROUND_RETRY_DELAY_MS = 1_000;

/**
 * The ground points whose height is measured: the first and last of each run
 * on the ground, and one every GROUND_ANCHOR_SPACING_M between (parked
 * stretches collapse into one).
 */
function groundAnchors(samples: ReplaySample[]) {
  const anchors: number[] = [];
  let last: ReplaySample | undefined;
  samples.forEach((s, i) => {
    if (!s.onGround) return;
    const runStart = i === 0 || !samples[i - 1].onGround;
    const runEnd = i === samples.length - 1 || !samples[i + 1].onGround;
    const far =
      !last ||
      Math.hypot(
        (s.lat - last.lat) * 111_320,
        (s.lon - last.lon) * 111_320 * Math.cos((s.lat * Math.PI) / 180),
      ) >= GROUND_ANCHOR_SPACING_M;
    if (runStart || runEnd || far) {
      anchors.push(i);
      last = s;
    }
  });
  return anchors;
}

/**
 * Heights for every point on the ground from the anchors measured so far:
 * interpolated between the measured anchors on either side within the same
 * run on the ground, or the nearest one at a run's ends.
 */
function interpolateGround(samples: ReplaySample[], measured: Map<number, number>) {
  const heights = new Map<number, number>();
  let i = 0;
  while (i < samples.length) {
    if (!samples[i].onGround) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < samples.length && samples[j + 1].onGround) j++;
    const known = [...measured.keys()].filter((k) => k >= i && k <= j).sort((a, b) => a - b);
    if (known.length > 0) {
      let k = 0;
      for (let n = i; n <= j; n++) {
        while (k + 1 < known.length && known[k + 1] <= n) k++;
        const a = known[k];
        const b = known[k + 1];
        const ha = measured.get(a)!;
        heights.set(
          n,
          n <= a || b === undefined
            ? ha
            : ha + ((measured.get(b)! - ha) * (n - a)) / (b - a),
        );
      }
    }
    i = j + 1;
  }
  return heights;
}

/**
 * Measures the ground under the track in the background, nearest the moment
 * being played first, and hands every improvement to `apply`. Measuring all
 * at once took far too long (1,380 points ≈ 100 s), so the aircraft was put
 * at the aerodrome's one height, meters under a higher apron.
 */
async function refineGround(
  ground: GroundModel,
  samples: ReplaySample[],
  nowMs: () => number,
  apply: (heights: Map<number, number>) => void,
  cancelled: () => boolean,
) {
  const pending = new Set(groundAnchors(samples));
  const tries = new Map<number, number>();
  const measured = new Map<number, number>();
  while (pending.size > 0 && !cancelled()) {
    const now = nowMs();
    const batch = [...pending]
      .sort((a, b) => Math.abs(samples[a].time - now) - Math.abs(samples[b].time - now))
      .slice(0, GROUND_BATCH);
    const heights = await ground.sampleGroundMany(
      batch.map((i) => ({ lat: samples[i].lat, lng: samples[i].lon })),
    );
    if (cancelled()) return;
    let missed = 0;
    batch.forEach((index, n) => {
      const height = heights[n];
      const tried = (tries.get(index) ?? 0) + 1;
      tries.set(index, tried);
      if (height !== undefined) {
        measured.set(index, height + MEASURED_GROUND_CLEARANCE_M);
        pending.delete(index);
      } else if (tried >= GROUND_TRIES) {
        pending.delete(index);
      } else {
        missed++;
      }
    });
    if (measured.size > 0) apply(interpolateGround(samples, measured));
    // Nothing came back: tiles still loading; wait a moment.
    if (missed === batch.length) {
      await new Promise((resolve) => setTimeout(resolve, GROUND_RETRY_DELAY_MS));
    }
  }
}

function createReplayScene(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  ground: GroundModel,
  input: ReplaySceneInput,
  samples: ReplaySample[],
  onTime: (time: number) => void,
  onEnded: () => void,
  onLoaded: () => void,
) {
  const { scene, clock, camera } = viewer;
  const { points, zones } = input;

  // Sunlight and a shadow under the aircraft by day (the clock runs at the
  // flight's own time, so the sun stands where it stood); at night the light
  // comes from the camera so the aircraft is never in the dark.
  const removeLighting = attachSceneLighting(Cesium, viewer, {
    lat: samples[0].lat,
    lng: samples[0].lon,
  });

  // Zones: extruded from floor to ceiling, with the same sea-level
  // correction as the aircraft; labelled at their northern edge so the
  // label doesn't sit on the aerodrome.
  // A zone seen from inside tints the whole view: it fades while the
  // camera is in it or next to it.
  const zoneViews: Array<{
    zone: FlightZone;
    floorM: number;
    ceilingM: number;
    fill: CesiumModule.Color;
    fills: { normal: CesiumModule.Color; near: CesiumModule.Color; inside: CesiumModule.Color };
  }> = [];
  for (const zone of zones) {
    const color = Cesium.Color.fromCssColorString(zone.color ?? "#34d399");
    const fills = {
      normal: color.withAlpha(ZONE_FILL_ALPHA.normal),
      near: color.withAlpha(ZONE_FILL_ALPHA.near),
      inside: color.withAlpha(ZONE_FILL_ALPHA.inside),
    };
    const view = {
      zone,
      floorM: ground.zoneHeight(zone.minAltitude),
      ceilingM: ground.zoneHeight(zone.maxAltitude),
      fill: fills.normal,
      fills,
    };
    zoneViews.push(view);
    const hierarchy = new Cesium.PolygonHierarchy(
      Cesium.Cartesian3.fromDegreesArray(
        zone.coordinates.flatMap((c) => [c.lng, c.lat]),
      ),
      zone.holes?.map(
        (hole) =>
          new Cesium.PolygonHierarchy(
            Cesium.Cartesian3.fromDegreesArray(hole.flatMap((c) => [c.lng, c.lat])),
          ),
      ),
    );
    const labelAt = zoneLabelPoint(zone.coordinates);
    viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(
        labelAt.lng,
        labelAt.lat,
        ground.zoneHeight(zone.maxAltitude),
      ),
      polygon: {
        hierarchy,
        height: ground.zoneHeight(zone.minAltitude),
        extrudedHeight: ground.zoneHeight(zone.maxAltitude),
        material: new Cesium.ColorMaterialProperty(
          new Cesium.CallbackProperty(() => view.fill, false),
        ),
        outline: true,
        outlineColor: color.withAlpha(0.9),
      },
      label: {
        text: `${zone.name} · ${feet.format(zone.maxAltitude)} ft`,
        font: "12px sans-serif",
        showBackground: true,
        backgroundColor: Cesium.Color.BLACK.withAlpha(0.6),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  }

  const cameraCartographic = new Cesium.Cartographic();
  const removeZoneFadeListener = scene.preRender.addEventListener(() => {
    const at = Cesium.Cartographic.fromCartesian(
      camera.positionWC,
      undefined,
      cameraCartographic,
    );
    if (!at) return;
    const point = {
      lat: Cesium.Math.toDegrees(at.latitude),
      lng: Cesium.Math.toDegrees(at.longitude),
    };
    for (const view of zoneViews) {
      const inBand =
        at.height >= view.floorM - ZONE_NEAR_M && at.height <= view.ceilingM + ZONE_NEAR_M;
      if (!inBand) {
        view.fill = view.fills.normal;
        continue;
      }
      const { inside, distanceToEdge } = zoneOutlineContains(point, view.zone);
      view.fill =
        inside && at.height >= view.floorM && at.height <= view.ceilingM
          ? view.fills.inside
          : inside || distanceToEdge <= ZONE_NEAR_M
            ? view.fills.near
            : view.fills.normal;
    }
  });

  // Positions: on the ground, the aerodrome surface until the ground under
  // each point is measured (refineGround); in
  // the air, the smoothed altitude corrected to the ellipsoid.
  const positions = samples.map((s) =>
    Cesium.Cartesian3.fromDegrees(
      s.lon,
      s.lat,
      ground.toHeight(s.lat, s.lon, s.altitudeFt, s.onGround),
    ),
  );
  const times = samples.map((s) => Cesium.JulianDate.fromDate(new Date(s.time)));

  // Each position carries its velocity (speed, heading, climb rate), so the
  // aircraft follows smooth curves instead of turning sharply at each point.
  const position = new Cesium.SampledPositionProperty(undefined, 1);
  position.setInterpolationOptions({
    interpolationAlgorithm: Cesium.HermitePolynomialApproximation,
    interpolationDegree: 3,
  });
  const orientation = new Cesium.SampledProperty(Cesium.Quaternion);
  const groundState = new Cesium.SampledProperty(Number);
  const engine = new Cesium.SampledProperty(Number);
  for (const property of [orientation, groundState, engine]) {
    property.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    property.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
  }

  const settings = modelSettingsFor(input.modelUrl ?? DEFAULT_AIRCRAFT_MODEL_URL);
  const frame = northWestUpFrame(Cesium);
  const attitude = (
    point: CesiumModule.Cartesian3,
    headingDeg: number,
    pitchDeg: number,
    rollDeg: number,
  ) =>
    Cesium.Transforms.headingPitchRollQuaternion(
      point,
      new Cesium.HeadingPitchRoll(
        Cesium.Math.toRadians(headingDeg + settings.headingOffset),
        Cesium.Math.toRadians(pitchDeg + settings.pitchOffset),
        Cesium.Math.toRadians(rollDeg + settings.rollOffset),
      ),
      Cesium.Ellipsoid.WGS84,
      frame,
    );

  const velocities: CesiumModule.Cartesian3[] = [];
  samples.forEach((s, i) => {
    const point = positions[i];
    const previous = i > 0 ? samples[i - 1] : undefined;
    const next = samples[i + 1];
    const dtPrev = previous ? (s.time - previous.time) / 1000 : undefined;
    let velocity: CesiumModule.Cartesian3;
    const gapBefore =
      s.afterGap || (dtPrev !== undefined && dtPrev > MAX_GAP_S);
    const gapAfter =
      !!next && (next.afterGap || (next.time - s.time) / 1000 > MAX_GAP_S);
    if (i > 0 && (gapBefore || gapAfter)) {
      // Next to a gap in the data: a full-speed tangent across it would
      // loop far off; go straight across instead.
      const other = gapAfter ? i + 1 : i - 1;
      const span = Math.abs(samples[other].time - s.time) / 1000;
      const chord = Cesium.Cartesian3.subtract(
        positions[Math.max(other, i)],
        positions[Math.min(other, i)],
        new Cesium.Cartesian3(),
      );
      velocity = Cesium.Cartesian3.divideByScalar(chord, span, chord);
    } else {
      velocity = velocityVector(
        Cesium,
        point,
        s.heading,
        curveSpeedMps(
          s.speedKt,
          previous ? Cesium.Cartesian3.distance(positions[i - 1], point) : undefined,
          dtPrev,
        ),
        s.onGround ? 0 : s.climbFpm * FPM_TO_MPS,
      );
    }
    velocities[i] = hermiteVelocity(Cesium, velocity);
    position.addSample(times[i], point, [velocities[i]]);
    orientation.addSample(times[i], attitude(point, s.heading, s.pitch, s.roll));
    groundState.addSample(times[i], s.onGround ? 1 : 0);
    engine.addSample(times[i], s.engineOn ? 1 : 0);
  });

  // Across a gap the aircraft goes straight from one point to the next.
  // Turning slowly from the heading before the gap to the one after it, it
  // moved sideways (e.g. a 4-minute taxi without data): instead it turns
  // to face the way it goes, keeps that heading level, and turns back to
  // the recorded heading at the end of the gap.
  samples.forEach((s, i) => {
    const next = samples[i + 1];
    if (!next) return;
    const spanS = (next.time - s.time) / 1000;
    if (!next.afterGap && spanS <= MAX_GAP_S) return;
    if (Cesium.Cartesian3.distance(positions[i], positions[i + 1]) < GAP_TURN_MIN_DISTANCE_M) {
      return;
    }
    const heading = bearingDeg(s.lat, s.lon, next.lat, next.lon);
    const turnS = Math.min(GAP_TURN_S, spanS / 4);
    for (const [at, from] of [
      [s.time + turnS * 1000, i],
      [next.time - turnS * 1000, i + 1],
    ] as const) {
      const time = Cesium.JulianDate.fromDate(new Date(at));
      orientation.addSample(
        time,
        attitude(position.getValue(time) ?? positions[from], heading, 0, 0),
      );
    }
  });

  // The clock runs over the whole recording (as the slider does); the
  // aircraft is held at its first / last sample outside the samples.
  // (Cesium's HOLD extrapolation with velocities returns wrong positions.)
  const start = Cesium.JulianDate.fromDate(new Date(points[0].time));
  const stop = Cesium.JulianDate.fromDate(new Date(points.at(-1)!.time));
  const firstSample = times[0];
  const lastSample = times.at(-1)!;
  const clampedTime = new Cesium.JulianDate();
  const sampleTime = (time: CesiumModule.JulianDate) => {
    if (Cesium.JulianDate.lessThan(time, firstSample)) return firstSample;
    if (Cesium.JulianDate.greaterThan(time, lastSample)) return lastSample;
    return Cesium.JulianDate.clone(time, clampedTime);
  };
  const drawnPosition = new Cesium.CallbackPositionProperty(
    (time, result) => position.getValue(sampleTime(time!), result),
    false,
  );
  const onGroundAt = (time: CesiumModule.JulianDate) =>
    (groundState.getValue(sampleTime(time)) ?? 0) >= 0.5;

  // The whole route, faint, so the flight's shape shows before playing. On
  // the ground it is draped on the surface (runway, taxiway).
  const runs: Array<{ onGround: boolean; positions: CesiumModule.Cartesian3[] }> = [];
  samples.forEach((s, i) => {
    const run = runs.at(-1);
    if (run && s.afterGap) {
      // No line across a gap in the data (API: afterGap).
      runs.push({ onGround: s.onGround, positions: [positions[i]] });
    } else if (run && run.onGround === s.onGround) run.positions.push(positions[i]);
    else {
      // Start where the previous run ends, so the line is unbroken.
      runs.push({
        onGround: s.onGround,
        positions: run ? [run.positions.at(-1)!, positions[i]] : [positions[i]],
      });
    }
  });
  // Not clampToGround: draped lines are built in a Cesium worker that
  // fetches Assets/approximateTerrainHeights.json, and when the server
  // refuses that request the whole scene stops with a render error. Ground
  // samples are already at the measured surface; depthFailMaterial keeps the
  // line visible where the 3D tiles cover it.
  for (const run of runs) {
    if (run.positions.length < 2) continue;
    const material = Cesium.Color.fromCssColorString(
      run.onGround ? COLORS.trailGround : COLORS.route,
    ).withAlpha(run.onGround ? 0.6 : 0.35);
    viewer.entities.add({
      polyline: {
        positions: run.positions,
        width: run.onGround ? 3 : 2,
        material,
        depthFailMaterial: run.onGround ? material : undefined,
      },
    });
  }

  // Gaps in the data: a dashed line straight across (where the aircraft is
  // drawn going); amber while GPS was lost, grey with no data. The reason
  // and length are on the aircraft's label while it is in the gap.
  samples.forEach((s, i) => {
    const next = samples[i + 1];
    if (!next) return;
    const spanS = (next.time - s.time) / 1000;
    if (!next.afterGap && spanS <= MAX_GAP_S) return;
    const gap = input.gaps.find((g) => g.from < next.time && g.to > s.time);
    const gpsLost = gap?.reason === "gpsLost";
    const onGround = s.onGround && next.onGround;
    const from = positions[i];
    const to = positions[i + 1];
    if (Cesium.Cartesian3.distance(from, to) >= GAP_TURN_MIN_DISTANCE_M) {
      const material = new Cesium.PolylineDashMaterialProperty({
        color: Cesium.Color.fromCssColorString(
          gpsLost ? COLORS.gapGpsLost : COLORS.gapNoData,
        ).withAlpha(0.6),
        dashLength: 12,
      });
      viewer.entities.add({
        polyline: {
          positions: [from, to],
          width: 2,
          arcType: Cesium.ArcType.NONE,
          material,
          depthFailMaterial: onGround ? material : undefined,
        },
      });
    }
  });

  // The aircraft, its flown path, and a label with altitude and height.
  const durationS = Cesium.JulianDate.secondsDifference(stop, start);
  // Circuit sessions (ET-37): the flown path shows only the current circuit,
  // from the touchdown before it, so 15 loops don't pile up; the faint route
  // above still shows the others.
  const touchdowns = samples.flatMap((s, i) =>
    i > 0 && s.onGround && !samples[i - 1].onGround ? [times[i]] : [],
  );
  const airborneLegs = samples.filter(
    (s, i) => !s.onGround && (i === 0 || samples[i - 1].onGround),
  ).length;
  const flownTrailS = (time: CesiumModule.JulianDate) => {
    if (airborneLegs < 2) return durationS + 1;
    let from = start;
    for (const touchdown of touchdowns) {
      if (Cesium.JulianDate.lessThan(touchdown, time)) from = touchdown;
      else break;
    }
    return Math.max(0, Cesium.JulianDate.secondsDifference(time, from)) + 1;
  };
  const trailColor = Cesium.Color.fromCssColorString(COLORS.trail);
  const trailGroundColor = Cesium.Color.fromCssColorString(COLORS.trailGround);
  let labelIndex = -1;
  let labelText = "";
  let labelGap: ReplayGap | undefined;
  const propellerScratch = new Cesium.Quaternion();

  const gapAt = (time: CesiumModule.JulianDate) => {
    const at = Cesium.JulianDate.toDate(sampleTime(time)).getTime();
    return input.gaps.find((g) => at > g.from && at < g.to);
  };
  const gapImage = (time: CesiumModule.JulianDate): TextImage => {
    const gap = gapAt(time);
    if (!gap) return cachedTextImage(" ");
    const gpsLost = gap.reason === "gpsLost";
    return cachedTextImage(
      `${gpsLost ? input.labels.gpsLost : input.labels.noData} · ${input.labels.gapDuration(Math.round((gap.to - gap.from) / 1000))}`,
      { fontSize: 12, color: gpsLost ? COLORS.gapGpsLost : "#e5e5e5" },
    );
  };

  const aircraft = viewer.entities.add({
    availability: new Cesium.TimeIntervalCollection([
      new Cesium.TimeInterval({ start, stop }),
    ]),
    position: drawnPosition,
    orientation: new Cesium.CallbackProperty(
      (time, result) => orientation.getValue(sampleTime(time!), result),
      false,
    ),
    model: {
      uri: DEFAULT_AIRCRAFT_MODEL_URL,
      shadows: Cesium.ShadowMode.ENABLED,
      minimumPixelSize: settings.minimumPixelSize,
      maximumScale: settings.maximumScale,
      scale: settings.scale,
      // No heightReference: ground positions already sit on the surface
      // measured under each point (groundHeights).
      nodeTransformations: new Cesium.PropertyBag({
        [PROPELLER_NODE]: new Cesium.NodeTransformationProperty({
          rotation: new Cesium.CallbackProperty((time) => {
            if ((engine.getValue(sampleTime(time!)) ?? 0) < 0.5) {
              return Cesium.Quaternion.IDENTITY;
            }
            const angle =
              (time!.secondsOfDay * PROPELLER_RAD_PER_S) % Cesium.Math.TWO_PI;
            return Cesium.Quaternion.fromAxisAngle(
              Cesium.Cartesian3.UNIT_X,
              angle,
              propellerScratch,
            );
          }, false),
        }),
      }),
    },
    label: {
      text: new Cesium.CallbackProperty((time) => {
        const index = sampleIndexAt(
          samples,
          Cesium.JulianDate.toDate(sampleTime(time!)).getTime(),
        );
        const at = Cesium.JulianDate.toDate(sampleTime(time!)).getTime();
        const gap = input.gaps.find((g) => at > g.from && at < g.to);
        if (index !== labelIndex || gap !== labelGap) {
          labelIndex = index;
          labelGap = gap;
          const s = samples[index];
          labelText = s.onGround
            ? input.callsign
            : `${input.callsign} · ${feet.format(s.altitudeFt)} ft · ${feet.format(s.heightAglFt)} AGL`;
        }
        return labelText;
      }, false),
      font: "12px monospace",
      showBackground: true,
      backgroundColor: Cesium.Color.BLACK.withAlpha(0.55),
      pixelOffset: new Cesium.Cartesian2(0, -44),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    // The gap line ("GPS lost · 5 min") is a billboard drawn by the browser,
    // which shapes Arabic; see createTextImage.
    billboard: {
      image: new Cesium.CallbackProperty((time) => gapImage(time!).canvas, false),
      width: new Cesium.CallbackProperty((time) => gapImage(time!).width, false),
      height: new Cesium.CallbackProperty((time) => gapImage(time!).height, false),
      show: new Cesium.CallbackProperty((time) => gapAt(time!) !== undefined, false),
      pixelOffset: new Cesium.Cartesian2(0, -24),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    path: {
      leadTime: 0,
      trailTime: new Cesium.CallbackProperty((time) => flownTrailS(time!), false),
      width: 4,
      resolution: 1,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.2,
        color: new Cesium.CallbackProperty(
          (time) => (onGroundAt(time!) ? trailGroundColor : trailColor),
          false,
        ),
      }),
    },
  });

  // The aircraft's own model, once lifted so its wheels are on its origin.
  if (input.modelUrl) {
    const modelUrl = input.modelUrl;
    groundedModelUrl(modelUrl).then((uri) => {
      if (viewer.isDestroyed() || !uri || !aircraft.model) return;
      aircraft.model.uri = new Cesium.ConstantProperty(uri);
    });
  }

  // Navigation lights, strobe and propeller disc, while the engine runs.
  let modelPoints: ModelPoints | null = null;
  loadModelPoints(Cesium, input.modelUrl ?? DEFAULT_AIRCRAFT_MODEL_URL).then((points) => {
    modelPoints = points;
  });
  const removeModelLights = addModelLights(
    Cesium,
    viewer,
    aircraft,
    () => modelPoints,
    () => settings,
    (time) => (engine.getValue(sampleTime(time)) ?? 0) >= 0.5,
  );

  // A line from the aircraft down to the ground while in the air.
  const dropTop = new Cesium.Cartesian3();
  const dropCartographic = new Cesium.Cartographic();
  viewer.entities.add({
    polyline: {
      positions: new Cesium.CallbackProperty((time) => {
        const top = position.getValue(sampleTime(time!), dropTop);
        const at = top && Cesium.Cartographic.fromCartesian(top, undefined, dropCartographic);
        if (!top || !at) return [];
        const s = samples[sampleIndexAt(samples, Cesium.JulianDate.toDate(sampleTime(time!)).getTime())];
        const groundM =
          ground.aerodromeGroundM ?? at.height - s.heightAglFt * FEET_TO_METERS;
        return [
          Cesium.Cartesian3.clone(top),
          Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM),
        ];
      }, false),
      show: new Cesium.CallbackProperty((time) => {
        if (onGroundAt(time!)) return false;
        const s = samples[sampleIndexAt(samples, Cesium.JulianDate.toDate(sampleTime(time!)).getTime())];
        return s.heightAglFt > DROP_LINE_MIN_AGL_FT;
      }, false),
      width: 1.5,
      arcType: Cesium.ArcType.NONE,
      material: new Cesium.PolylineDashMaterialProperty({
        color: Cesium.Color.WHITE.withAlpha(0.55),
        dashLength: 8,
      }),
    },
  });

  // Takeoff and touchdown where they really happened, on the surface.
  const marker = (time: number | null, color: string) => {
    if (time == null) return;
    const s = samples[sampleIndexAt(samples, time)];
    viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat),
      point: {
        pixelSize: 12,
        color: Cesium.Color.fromCssColorString(color),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  };
  marker(input.takeoffTime, COLORS.takeoff);
  marker(input.landingTime, COLORS.landing);

  // The view is shown once the 3D world around it has loaded (the tiles
  // stay loaded for a few frames in a row), or after a timeout.
  let loadedFrames = 0;
  let loadedReported = false;
  const loadStartedAt = performance.now();
  const removeLoadedListener = scene.postRender.addEventListener(() => {
    if (loadedReported) return;
    let tilesLoaded = scene.globe.show ? scene.globe.tilesLoaded : false;
    for (let i = 0; i < scene.primitives.length; i++) {
      const primitive = scene.primitives.get(i);
      if (primitive instanceof Cesium.Cesium3DTileset) tilesLoaded = primitive.tilesLoaded;
    }
    loadedFrames = tilesLoaded ? loadedFrames + 1 : 0;
    if (loadedFrames >= LOADED_FRAMES || performance.now() - loadStartedAt > LOAD_TIMEOUT_MS) {
      loadedReported = true;
      onLoaded();
    }
  });

  clock.startTime = start.clone();
  clock.stopTime = stop.clone();
  clock.currentTime = start.clone();
  clock.clockRange = Cesium.ClockRange.CLAMPED;
  clock.shouldAnimate = false;

  // Report the replay time to React, throttled; and notice the end.
  let lastReport = 0;
  const report = () => {
    onTime(Cesium.JulianDate.toDate(clock.currentTime).getTime());
  };
  const removeTickListener = clock.onTick.addEventListener(() => {
    if (!clock.shouldAnimate) return;
    const now = performance.now();
    if (now - lastReport >= TICK_INTERVAL_MS) {
      lastReport = now;
      report();
    }
    if (Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, stop)) {
      report();
      onEnded();
    }
  });

  const routeSphere = Cesium.BoundingSphere.fromPoints(positions);
  // Never zoom in closer than ~1.5 km, e.g. for a ground run.
  routeSphere.radius = Math.max(routeSphere.radius, 1500);

  let cameraMode: ReplayCamera = "overview";

  // Chase camera: behind the aircraft, turning with it. Zoom and tilt are the
  // user's (mouse wheel / drag) and carry over between frames; the heading
  // always follows the aircraft.
  const chase = {
    range: CHASE_RANGE_M,
    pitch: Cesium.Math.toRadians(CHASE_PITCH_DEG),
    heading: undefined as number | undefined,
    /** True once the camera is locked onto the aircraft. */
    locked: false,
  };
  const chaseTarget = new Cesium.Cartesian3();
  const chaseCartographic = new Cesium.Cartographic();
  const scratchEnu = new Cesium.Matrix4();
  const scratchLocal = new Cesium.Cartesian3();

  /** Direction of travel at `time`, radians clockwise from north. */
  function headingAt(time: CesiumModule.JulianDate) {
    const before = drawnPosition.getValue(Cesium.JulianDate.addSeconds(time, -2, new Cesium.JulianDate()));
    const after = drawnPosition.getValue(Cesium.JulianDate.addSeconds(time, 2, new Cesium.JulianDate()));
    if (!before || !after || Cesium.Cartesian3.distance(before, after) < 1) {
      return undefined; // Standing still: keep the last heading.
    }
    Cesium.Transforms.eastNorthUpToFixedFrame(before, undefined, scratchEnu);
    Cesium.Matrix4.inverseTransformation(scratchEnu, scratchEnu);
    const local = Cesium.Matrix4.multiplyByPoint(scratchEnu, after, scratchLocal);
    return Math.atan2(local.x, local.y);
  }

  // Before the first movement (engine start, taxi), face the way it's parked.
  chase.heading = Cesium.Math.toRadians(samples[0].heading);

  const removeChaseListener = scene.preUpdate.addEventListener(() => {
    if (cameraMode !== "follow") return;
    const target = drawnPosition.getValue(clock.currentTime, chaseTarget);
    if (!target) return;
    // Never follow the aircraft under the ground (a bad position would take
    // the camera inside the Earth): hold it at least on the aerodrome ground.
    const at = Cesium.Cartographic.fromCartesian(target, undefined, chaseCartographic);
    if (!at) return;
    const groundM = ground.aerodromeGroundM;
    if (groundM !== undefined && at.height < groundM - CHASE_MAX_BELOW_GROUND_M) {
      Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM, undefined, target);
    }

    if (chase.locked) {
      // Pick up what the user did with the mouse since the last frame.
      chase.range = Cesium.Math.clamp(
        Cesium.Cartesian3.magnitude(camera.position),
        CHASE_MIN_RANGE_M,
        CHASE_MAX_RANGE_M,
      );
      chase.pitch = Cesium.Math.clamp(
        camera.pitch,
        Cesium.Math.toRadians(-85),
        Cesium.Math.toRadians(-3),
      );
    }

    const heading = headingAt(clock.currentTime);
    if (heading !== undefined) {
      if (chase.heading === undefined) chase.heading = heading;
      // Ease toward the new heading rather than snapping at every point.
      const diff = Cesium.Math.negativePiToPi(heading - chase.heading);
      chase.heading += diff * CHASE_SMOOTHING;
    }

    camera.lookAt(
      target,
      new Cesium.HeadingPitchRange(chase.heading ?? 0, chase.pitch, chase.range),
    );
    chase.locked = true;
  });

  function setCamera(mode: ReplayCamera, duration = 1.2) {
    cameraMode = mode;
    if (mode === "follow") return; // The preUpdate listener takes over.

    // Release the chase lock, so the camera moves freely again.
    chase.locked = false;
    camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    const pitch = mode === "topDown" ? -90 : -45;
    camera.flyToBoundingSphere(routeSphere, {
      duration,
      offset: new Cesium.HeadingPitchRange(
        0,
        Cesium.Math.toRadians(pitch),
        routeSphere.radius * (mode === "topDown" ? 3 : 2.6),
      ),
    });
  }
  setCamera("overview", 0);

  return {
    setPlaying(playing: boolean) {
      // Playing again after the end starts over.
      if (playing && Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, stop)) {
        clock.currentTime = start.clone();
      }
      clock.shouldAnimate = playing;
    },
    setSpeed(speed: number) {
      clock.multiplier = speed;
    },
    setCamera(mode: ReplayCamera) {
      if (mode !== cameraMode || mode !== "follow") setCamera(mode);
    },
    seek(time: number) {
      clock.currentTime = Cesium.JulianDate.fromDate(new Date(time));
      report();
    },
    /** The moment being played, Unix ms. */
    currentTime() {
      return Cesium.JulianDate.toDate(clock.currentTime).getTime();
    },
    /** Measured ground heights (ellipsoid, m) for points on the ground. */
    setGroundHeights(heights: Map<number, number>) {
      for (const [i, height] of heights) {
        const s = samples[i];
        const point = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, height);
        positions[i] = point;
        position.addSample(times[i], point, [velocities[i]]);
      }
    },
    destroy() {
      removeTickListener();
      removeChaseListener();
      removeLighting();
      removeModelLights();
      removeZoneFadeListener();
      removeLoadedListener();
    },
  };
}

type ReplayMapProps = {
  points: ReplayPoint[];
  zones: FlightZone[];
  /** Home aerodrome: its measured ground corrects all heights. */
  airfield: AirfieldLayout | null;
  /** The aircraft's own 3D model; the default one when undefined. */
  modelUrl?: string;
  callsign: string;
  takeoffTime: number | null;
  landingTime: number | null;
  gaps: ReplayGap[];
  labels: ReplayMapLabels;
  googleMapsApiKey?: string;
  playing: boolean;
  speed: number;
  camera: ReplayCamera;
  /** The replay time (Unix ms), reported while playing and after a seek. */
  onTime: (time: number) => void;
  onEnded: () => void;
  onReady: (api: ReplayMapApi | null) => void;
  onError: () => void;
};

export default function ReplayMap(props: ReplayMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ReturnType<typeof createReplayScene> | null>(null);
  // Latest props, read by the scene's callbacks and when it finishes loading.
  const propsRef = useRef(props);

  const { playing, speed, camera } = props;
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    propsRef.current = props;
  });

  useEffect(() => {
    sceneRef.current?.setPlaying(playing);
  }, [playing]);

  useEffect(() => {
    sceneRef.current?.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    sceneRef.current?.setCamera(camera);
  }, [camera]);

  useEffect(() => {
    let cancelled = false;
    let viewer: CesiumModule.Viewer | null = null;

    loadCesium()
      .then(async (Cesium) => {
        if (cancelled || !containerRef.current) return;
        const current = propsRef.current;
        viewer = createViewer(Cesium, containerRef.current, current.googleMapsApiKey);
        const ground = createGroundModel(Cesium, viewer);
        // Heights depend on the ground measured at the aerodrome, so the
        // flight is drawn once that is known (a few seconds at most).
        await ground.measureGround(current.airfield);
        if (cancelled) return;
        const samples = prepareReplayTrack(current.points);
        if (samples.length === 0) throw new Error("No usable track points");

        const scene = createReplayScene(
          Cesium,
          viewer,
          ground,
          {
            points: current.points,
            zones: current.zones,
            airfield: current.airfield,
            modelUrl: current.modelUrl,
            callsign: current.callsign,
            takeoffTime: current.takeoffTime,
            landingTime: current.landingTime,
            gaps: current.gaps,
            labels: current.labels,
          },
          samples,
          (time) => propsRef.current.onTime(time),
          () => propsRef.current.onEnded(),
          () => setLoaded(true),
        );
        const latest = propsRef.current;
        scene.setSpeed(latest.speed);
        scene.setCamera(latest.camera);
        scene.setPlaying(latest.playing);
        sceneRef.current = scene;
        latest.onReady({ seek: scene.seek });
        void refineGround(
          ground,
          samples,
          scene.currentTime,
          scene.setGroundHeights,
          () => cancelled,
        );
      })
      .catch((error) => {
        console.error(error);
        if (!cancelled) propsRef.current.onError();
      });

    return () => {
      cancelled = true;
      if (sceneRef.current) {
        propsRef.current.onReady(null);
        sceneRef.current.destroy();
        sceneRef.current = null;
      }
      if (viewer && !viewer.isDestroyed()) viewer.destroy();
    };
    // The scene is built once per flight; later prop changes go through the
    // effects above.
  }, []);

  return (
    <>
      <div ref={containerRef} className="absolute inset-0" />
      {!loaded && (
        <div className="absolute inset-0 grid place-items-center bg-card text-sm text-foreground-2">
          {props.labels.loading}
        </div>
      )}
    </>
  );
}
