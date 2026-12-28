"use client";

import { useEffect, useRef, useState } from "react";
// Types only: the Cesium runtime is the prebuilt bundle served from
// public/cesium (see loadCesium), so Next.js never has to bundle it.
import type * as CesiumModule from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import type {
  AircraftMapApi,
  AircraftTrailPoint,
  AircraftUpdate,
  AirfieldLayout,
  CameraMode,
  CameraNudge,
  FlightZone,
  MapMarker,
} from "@/types/aircraft";
import {
  type Cesium,
  FEET_TO_METERS,
  createViewer,
  loadCesium,
} from "@/lib/aircraft/cesium";
import { groundedModelUrl } from "@/lib/aircraft/glb-ground";
import {
  createGroundModel,
  northWestUpFrame as createNorthWestUpFrame,
  velocityVector,
  hermiteVelocity,
  MEASURED_GROUND_CLEARANCE_M,
} from "@/lib/aircraft/ground";
import {
  DEFAULT_AIRCRAFT_MODEL_URL,
  DEFAULT_MODEL_SETTINGS,
  type ModelSettings,
  PROPELLER_NODE,
  modelSettingsFor,
} from "@/lib/aircraft/model-settings";
import {
  FPM_TO_MPS,
  MAX_GAP_S,
  MIN_FIX_INTERVAL_MS,
  MIN_HEADING_SPEED_KT,
  createAltitudeSmoother,
  createAttitudeFilter,
  createGroundStateFilter,
  curveSpeedMps,
  isValidFix,
} from "@/lib/aircraft/motion";
import {
  cachedTextImage,
  createTextImage,
  type TextImage,
} from "@/lib/aircraft/text-image";
import {
  getAircraftZoneState,
  zoneLabelPoint,
  zoneOutlineContains,
} from "@/lib/aircraft/zones";
import { attachSceneLighting } from "@/lib/aircraft/lighting";
import { addModelLights, loadModelPoints, type ModelPoints } from "@/lib/aircraft/model-lights";

// Smooth playback: each aircraft is drawn a little in the past, so there is
// always a "next" position to move toward instead of stopping and jumping.
// How far back is learned per aircraft from how late its positions arrive
// (tracker interval + polling + network), within these bounds, seconds.
// ET-37: with a 1 s minimum the buffer was ~2 s, and 2.3 s arrival jitter
// emptied it: the aircraft stopped in the air, then sprinted to catch up.
// At least 3 s behind real time, which is fine for ops.
const MIN_DELAY_S = 3;
const INITIAL_DELAY_S = 3;
const MAX_DELAY_S = 30;
/** Added to the measured need, seconds. */
const DELAY_MARGIN_S = 1;
/** Share of the gap closed per position when the feed gets faster. */
const DELAY_DECAY = 0.05;
/** How fast the delay may change: playback runs at 1 ± this rate, so a
 * catch-up isn't noticeable. */
const DELAY_RATE = 0.1;
/** Buffer left (newest sample − drawn moment) below which playback slows
 * down, seconds, and how much slower at most: 0.2 = down to 0.8× speed. */
const LOW_BUFFER_S = 1;
const LOW_BUFFER_SLOWDOWN = 0.2;
/** More than this behind what the feed needs, seconds: catch up at the
 * faster rate (1.3× speed) rather than over minutes. */
const FAR_BEHIND_S = 5;
const FAST_CATCH_UP_RATE = 0.3;

/** The drawn position is tagged "Data delayed" past this, and red past the
 * next (ET-37: uploads stall 10–45 s in the base turn). */
const DATA_AGE_NOTICE_S = 5;
const DATA_AGE_ALERT_S = 20;
/**
 * Recent track only, unless "Full track" is on (ET-37: 15 overlapping
 * circuits cluttered the view): the last RECENT_BRIGHT_S at full strength,
 * then faint up to RECENT_TRAIL_S, seconds.
 */
const RECENT_BRIGHT_S = 60;
const RECENT_TRAIL_S = 180;
const RECENT_TAIL_ALPHA = 0.3;
/** The line down to the ground is drawn above this height. */
const DROP_LINE_MIN_AGL_FT = 15;
/**
 * No fix for this long (when the backend sends no signal-loss timeout): the
 * aircraft is drawn as a ghost at its last known position, so one held in
 * the air after the signal was lost doesn't look like it is hovering.
 */
const DEFAULT_STALE_AFTER_S = 60;
/** Data-age tag background: late, and very late. */
const DATA_AGE_BACKGROUND = "rgba(180, 83, 9, 0.85)";
const DATA_AGE_ALERT_BACKGROUND = "rgba(220, 38, 38, 0.9)";
const GPS_LOST_COLOR = "#fbbf24";

/** Markers estimated lower than this above the surface are put on it:
 * GPS height near the ground is meters off. */
const MARKER_GROUND_SNAP_M = 15;

// Overview camera (initial view and Reset): distance from the centre of the
// flight area and downward tilt.
const OVERVIEW_RANGE_M = 20_000;
const OVERVIEW_PITCH_DEG = -35;

// Follow camera: behind the aircraft, turning with it. Zoom and tilt are the
// user's (mouse wheel / drag) and are kept while following.
const CHASE_RANGE_M = 120;
const CHASE_PITCH_DEG = -15;
const CHASE_MIN_RANGE_M = 20;
const CHASE_MAX_RANGE_M = 5_000;
/** Seconds for the camera to swing most of the way round after a turn. */
const CHASE_TURN_TIME_S = 1.2;

// On-map zoom / rotate buttons: one press zooms by this factor or turns the
// view by this angle, eased over a few frames instead of jumping.
const ZOOM_STEP_FACTOR = 2;
const ROTATE_STEP_DEG = 15;
/** Seconds for a press to play out most of the way. */
const NUDGE_EASE_TIME_S = 0.12;
/** The free camera stops zooming in this close to what it looks at. */
const MIN_ZOOM_DISTANCE_M = 30;
const MAX_ZOOM_DISTANCE_M = 2_000_000;

/** Propeller turn rate while the engine runs, radians per second. Slower
 * than real (which would strobe at 60 fps), but reads as spinning. */
const PROPELLER_RAD_PER_S = 14;

/** Text the map draws itself, in the page's language. */
export type AircraftMapLabels = {
  /** On the aircraft while its tracker has no GPS fix. */
  gpsLost: string;
  /** "Data 12 s old". */
  dataAge: (seconds: number) => string;
  /** Over the map until the 3D world around the aerodrome has loaded. */
  loading: string;
};

const DEFAULT_LABELS: AircraftMapLabels = {
  gpsLost: "GPS lost",
  dataAge: (seconds) => `Data delayed ${seconds} s`,
  loading: "Loading 3D map…",
};

type AircraftTrack = {
  entity: CesiumModule.Entity;
  /** Draws the flown route; separate so it can end where the model is. */
  pathEntity: CesiumModule.Entity;
  /** The faint older part of the recent track (hidden with "Full track"). */
  tailEntity: CesiumModule.Entity;
  /** Reported positions and attitudes, at their own timestamps. */
  position: CesiumModule.SampledPositionProperty;
  orientation: CesiumModule.SampledProperty;
  /** 1 while reported on the ground, 0 in the air. */
  ground: CesiumModule.SampledProperty;
  /** 1 while the engine runs, 0 when it is off. */
  engine: CesiumModule.SampledProperty;
  trail: CesiumModule.PolylineGlowMaterialProperty;
  /** Seconds this aircraft is drawn behind the clock, and where it is heading. */
  delay: number;
  targetDelay: number;
  /** Time of the newest sample, Unix ms. */
  lastTime: number;
  /** First and newest sample; playback never leaves this range. */
  firstSample: CesiumModule.JulianDate;
  lastSample: CesiumModule.JulianDate;
  /** Ground / air as drawn, decided from speed and height (see motion.ts). */
  groundState: ReturnType<typeof createGroundStateFilter>;
  /** Smoothed altitude and climb rate in the air. */
  altitude: ReturnType<typeof createAltitudeSmoother>;
  attitude: ReturnType<typeof createAttitudeFilter>;
  /** The tracker reports without a GPS fix: the last good position is held. */
  gpsLost: boolean;
  /** Label under the model with the age of the drawn position. */
  ageEntity: CesiumModule.Entity;
  /** "GPS lost" under the callsign label. */
  gpsLostEntity: CesiumModule.Entity;
  /** Vertical line from the aircraft down to the ground. */
  dropLineEntity: CesiumModule.Entity;
  /** Height above the aerodrome of the newest fix, feet. */
  lastAglFt: number | undefined;
  /**
   * Start of the flight in progress: the drawn path begins there. null when
   * not flying (no path), undefined when unknown (the last hour).
   */
  flightStart: CesiumModule.JulianDate | null | undefined;
  /** The model this aircraft asked for, and the settings of the one shown. */
  modelUrl: string | undefined;
  modelScale: number | undefined;
  modelSettings: ModelSettings;
  /** Lights and propeller in the model, once read from its file. */
  modelPoints: ModelPoints | null;
  removeLights: () => void;
  lastPoint: CesiumModule.Cartesian3;
  /**
   * The live route up to each signal gap, frozen as polylines, and the
   * dashed lines across the gaps: the path entity starts again after one.
   */
  gapEntities: CesiumModule.Entity[];
  /** Where the path entity starts, after the latest gap; null if none. */
  pathStart: CesiumModule.JulianDate | null;
  lastHeading: number;
  lastReport: AircraftUpdate | undefined;
};

type ZoneAlert = "idle" | "approaching" | "inside";

type ZoneRecord = {
  zone: FlightZone;
  entity: CesiumModule.Entity;
  /** Aircraft currently inside or approaching this zone, by aircraft id. */
  aircraftStates: Map<string, "inside" | "approaching">;
  /** Fill for the zone's alert state, before the camera fade. */
  baseFill: CesiumModule.Color;
  /** Fill drawn: baseFill, made fainter while the camera is in or near. */
  fill: CesiumModule.Color;
  outline: CesiumModule.Color;
  /** Where the camera is relative to the zone. */
  view: ZoneCameraView;
};

/** The camera inside a zone, near it, or away from it. */
type ZoneCameraView = "inside" | "near" | "away";

const ZONE_COLORS: Record<NonNullable<FlightZone["type"]>, string> = {
  normal: "#34d399",
  warning: "#fbbf24",
  restricted: "#f87171",
};

const ZONE_FILL_ALPHA: Record<ZoneAlert, number> = {
  idle: 0.14,
  approaching: 0.26,
  inside: 0.4,
};

/**
 * Most a zone fill may show while the camera is inside it or near it: a
 * tinted volume around the camera would color the whole view.
 */
const ZONE_CAMERA_ALPHA: Record<ZoneCameraView, number> = {
  inside: 0.03,
  near: 0.08,
  away: 1,
};
/** Closer than this to a zone's walls, floor or ceiling is near, meters. */
const ZONE_NEAR_M = 300;

/** The follow camera never looks at a point further below the aerodrome than this, meters. */
const CHASE_MAX_BELOW_GROUND_M = 20;

/** The map is shown once the 3D tiles stay loaded this many frames in a row... */
const LOADED_FRAMES = 10;
/** ...or after this long, whatever has loaded. */
const LOAD_TIMEOUT_MS = 12_000;

/** Dashed line across a signal gap: GPS lost, or nothing received. */
const GAP_COLORS = { gpsLost: "#fbbf24", noData: "#a3a3a3" } as const;

/** A longer gap between two trail points (lost signal) breaks the line. */
const TRAIL_GAP_MS = 60_000;

/** Route color of each warning / violation status; others use the default. */
const TRAIL_STATUS_COLORS: Record<string, string> = {
  nearBoundary: "#fbbf24",
  nearCeiling: "#fbbf24",
  atzAltitudeWarning: "#fbbf24",
  gpsFixLost: "#fbbf24",
  ceilingExceeded: "#f87171",
  outsideZone: "#f87171",
};

/** Camera distance for flyTo, meters. */
const FLY_TO_RANGE_M = 2_500;

/** Drawn width of the runway line, pixels. */
const RUNWAY_WIDTH_PX = 8;
/** Lines on the aerodrome surface sit this far above it, so the 3D tiles do
 * not swallow them. */
const SURFACE_LIFT_M = 0.3;

const feet = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function createAircraftScene(
  Cesium: Cesium,
  container: HTMLDivElement,
  center: { lat: number; lng: number },
  googleMapsApiKey: string | undefined,
  onSelect: (id: string) => void,
  onLoaded: () => void,
) {
  const viewer = createViewer(Cesium, container, googleMapsApiKey);
  const { scene, clock, camera } = viewer;

  // The map is shown once the 3D world in view has loaded (the tiles stay
  // loaded for a few frames in a row), or after a timeout.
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

  // Sunlight and shadows by day, light from the camera at night.
  const removeLighting = attachSceneLighting(Cesium, viewer, center);

  // Local frame with X = north, Y = west, Z = up, so heading 0 points the
  // model's nose north and positive heading turns clockwise (compass convention).
  const northWestUpFrame = createNorthWestUpFrame(Cesium);
  let labels = DEFAULT_LABELS;

  // --- Time -------------------------------------------------------------
  // The clock shows real time, corrected for this computer's clock being off
  // from the backend's. Each aircraft is drawn `track.delay` seconds behind it.
  let clockOffsetMs = 0;
  let paused = false;
  const nowMs = () => Date.now() + clockOffsetMs;
  clock.clockStep = Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER;
  clock.multiplier = 1;
  clock.currentTime = Cesium.JulianDate.fromDate(new Date(nowMs()));

  let lastFrame = performance.now();
  const removeTimeListener = scene.postRender.addEventListener(() => {
    const frame = performance.now();
    const dt = Math.min((frame - lastFrame) / 1000, 1);
    lastFrame = frame;
    if (paused) return;

    // Keep the clock on real time (it drifts, or jumps after a pause).
    const now = Cesium.JulianDate.fromDate(new Date(nowMs()));
    if (
      Math.abs(Cesium.JulianDate.secondsDifference(now, clock.currentTime)) >
      0.25
    ) {
      clock.currentTime = now;
    }
    // Ease each aircraft's delay toward what its feed needs, by speeding up
    // or slowing down its playback a little instead of jumping.
    const step = DELAY_RATE * dt;
    for (const track of tracks.values()) {
      // Never run dry: when the next fix is late, slow down smoothly before
      // reaching the newest sample, instead of stopping in the air there.
      const left = Cesium.JulianDate.secondsDifference(
        track.lastSample,
        clock.currentTime,
      ) + track.delay;
      if (track.flightStart !== null && left < LOW_BUFFER_S) {
        const slowdown =
          LOW_BUFFER_SLOWDOWN * Math.min(1, (LOW_BUFFER_S - left) / LOW_BUFFER_S);
        track.delay = Math.min(track.delay + slowdown * dt, MAX_DELAY_S);
        track.targetDelay = Math.max(track.targetDelay, track.delay);
        continue;
      }
      // Far behind after a long upload stall: catch up a little faster.
      const catchUp =
        track.delay - track.targetDelay > FAR_BEHIND_S
          ? FAST_CATCH_UP_RATE * dt
          : step;
      track.delay += Cesium.Math.clamp(
        track.targetDelay - track.delay,
        -catchUp,
        step,
      );
    }
  });

  /** The moment an aircraft is drawn at, for clock time `time`. */
  const shiftedTime = new Cesium.JulianDate();
  // Kept within the samples: with velocities attached, Cesium's HOLD
  // extrapolation returns a wrong position (off by meters, sometimes far
  // more), so the newest sample is held here instead.
  function playbackTime(track: AircraftTrack, time: CesiumModule.JulianDate) {
    const shifted = Cesium.JulianDate.addSeconds(
      time,
      -track.delay,
      shiftedTime,
    );
    if (Cesium.JulianDate.greaterThan(shifted, track.lastSample)) {
      return track.lastSample;
    }
    if (Cesium.JulianDate.lessThan(shifted, track.firstSample)) {
      return track.firstSample;
    }
    return shifted;
  }

  /**
   * Whole seconds since the newest fix was taken: "Data delayed" when
   * uploads stall. Not the playback delay, which is a few seconds anyway.
   */
  function fixAgeS(track: AircraftTrack) {
    return Number.isFinite(track.lastTime)
      ? Math.max(0, Math.floor((nowMs() - track.lastTime) / 1000))
      : 0;
  }

  /** Whole seconds between real time and the moment an aircraft is drawn at. */
  function dataAgeS(track: AircraftTrack) {
    return Math.floor(
      Cesium.JulianDate.secondsDifference(
        clock.currentTime,
        playbackTime(track, clock.currentTime),
      ),
    );
  }
  const gpsLostColor = Cesium.Color.fromCssColorString(GPS_LOST_COLOR);
  let staleAfterS = DEFAULT_STALE_AFTER_S;
  /** Billboard image and size for text drawn by createTextImage. */
  const textBillboard = (get: () => TextImage) => ({
    image: new Cesium.CallbackProperty(() => get().canvas, false),
    width: new Cesium.CallbackProperty(() => get().width, false),
    height: new Cesium.CallbackProperty(() => get().height, false),
  });
  /** Whether an aircraft's drawn position is its last known one, long ago. */
  const isStale = (track: AircraftTrack) => dataAgeS(track) > staleAfterS;
  const ghostColor = Cesium.Color.fromCssColorString("#cbd5e1").withAlpha(0.75);
  /**
   * Held in the air at its last known position: drawn lightly see-through,
   * so it doesn't look like it is hovering. Parked aircraft with old data
   * are normal and keep their colours.
   */
  const isGhost = (track: AircraftTrack) =>
    isStale(track) &&
    (track.ground.getValue(playbackTime(track, clock.currentTime)) ?? 1) < 0.5;

  // --- Height ------------------------------------------------------------
  // Shared with the replay (lib/aircraft/ground.ts): altitudes are AMSL,
  // Cesium heights are above the ellipsoid; the difference is measured at
  // the aerodrome before anything with a height is drawn.
  const groundModel = createGroundModel(Cesium, viewer);
  const { toHeight, sampleGround, measureGround } = groundModel;

  /**
   * Moves a position reported on the ground onto the surface actually under
   * it, once measured, so its label, route and the follow camera are there
   * too (the model itself is clamped by Cesium either way).
   */
  function settleOnGround(
    track: AircraftTrack,
    time: CesiumModule.JulianDate,
    lat: number,
    lng: number,
    velocity: CesiumModule.Cartesian3,
    tries = 3,
  ) {
    sampleGround(lat, lng).then((height) => {
      if (viewer.isDestroyed()) return;
      if (height === undefined) {
        // 3D tiles still loading there: try again shortly, else the
        // aircraft stays at the aerodrome's one height, which is meters
        // under a higher apron.
        if (tries > 1) {
          setTimeout(
            () => settleOnGround(track, time, lat, lng, velocity, tries - 1),
            1_000,
          );
        }
        return;
      }
      // Dropped meanwhile (signal gap reset) or not this track any more.
      if (tracks.get(track.entity.id) !== track) return;
      if (Cesium.JulianDate.lessThan(time, track.firstSample)) return;
      // Just above the measured surface, so the tyres don't flicker into it.
      const point = Cesium.Cartesian3.fromDegrees(
        lng,
        lat,
        height + MEASURED_GROUND_CLEARANCE_M,
      );
      track.position.addSample(time, point, [hermiteVelocity(Cesium, velocity)]);
      if (Cesium.JulianDate.equals(time, track.lastSample)) {
        track.lastPoint = point;
      }
    });
  }

  const selectedTrailColor = Cesium.Color.fromCssColorString("#38bdf8");
  const trailColor = Cesium.Color.WHITE.withAlpha(0.45);

  // aircraft id -> everything the scene keeps for that aircraft. Each one
  // owns its entity, samples and trail, so they animate independently.
  const tracks = new Map<string, AircraftTrack>();
  let selectedId: string | null = null;
  let cameraMode: CameraMode = "free";

  // zone id -> its entity and current alert state. Zones are drawn as true
  // 3D volumes: a polygon extruded from the zone's floor to its ceiling.
  const zoneRecords = new Map<string, ZoneRecord>();

  function applyZoneView(record: ZoneRecord) {
    const alpha = Math.min(record.baseFill.alpha, ZONE_CAMERA_ALPHA[record.view]);
    record.fill =
      alpha === record.baseFill.alpha
        ? record.baseFill
        : record.baseFill.withAlpha(alpha);
  }

  // Each frame: is the camera inside a zone, near one, or away? Only a
  // change restyles the zone.
  const cameraCartographic = new Cesium.Cartographic();
  const removeZoneFadeListener = scene.preRender.addEventListener(() => {
    if (zoneRecords.size === 0) return;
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
    for (const record of zoneRecords.values()) {
      const floorM = groundModel.zoneHeight(record.zone.minAltitude);
      const ceilingM = groundModel.zoneHeight(record.zone.maxAltitude);
      let view: ZoneCameraView = "away";
      if (at.height >= floorM - ZONE_NEAR_M && at.height <= ceilingM + ZONE_NEAR_M) {
        const { inside, distanceToEdge } = zoneOutlineContains(point, record.zone);
        view =
          inside && at.height >= floorM && at.height <= ceilingM
            ? "inside"
            : inside || distanceToEdge <= ZONE_NEAR_M
              ? "near"
              : "away";
      }
      if (view !== record.view) {
        record.view = view;
        applyZoneView(record);
      }
    }
  });

  function styleZone(record: ZoneRecord) {
    const states = Array.from(record.aircraftStates.values());
    const alert: ZoneAlert = states.includes("inside")
      ? "inside"
      : states.length > 0
        ? "approaching"
        : "idle";
    const type = record.zone.type ?? "normal";
    const violation = type === "restricted" && alert === "inside";
    const base = Cesium.Color.fromCssColorString(
      record.zone.color ?? ZONE_COLORS[type],
    );

    // Read by the entity's callback properties, so a state change only
    // recolors the existing geometry instead of rebuilding it.
    record.baseFill = base.withAlpha(violation ? 0.55 : ZONE_FILL_ALPHA[alert]);
    applyZoneView(record);
    record.outline = violation
      ? Cesium.Color.WHITE
      : base.withAlpha(alert === "idle" ? 0.7 : 1);

    const { name, minAltitude, maxAltitude } = record.zone;
    const text = `${name}\n${feet.format(minAltitude)} ft – ${feet.format(maxAltitude)} ft`;
    record.entity.label!.text = new Cesium.ConstantProperty(
      violation ? `${text}\nVIOLATION` : text,
    );
  }

  /** Re-evaluates one aircraft against one zone; true if the zone changed. */
  function evaluateZone(
    record: ZoneRecord,
    aircraftId: string,
    report: AircraftUpdate,
  ) {
    const state = getAircraftZoneState(report, record.zone);
    const previous = record.aircraftStates.get(aircraftId);
    const next =
      state === "inside" || state === "approaching" ? state : undefined;
    if (next === previous) return false;
    if (next) record.aircraftStates.set(aircraftId, next);
    else record.aircraftStates.delete(aircraftId);
    return true;
  }

  function createZone(zone: FlightZone): ZoneRecord {
    const { coordinates, minAltitude, maxAltitude } = zone;
    const labelPoint = zoneLabelPoint(coordinates);

    const entity = viewer.entities.add({
      name: zone.name,
      position: Cesium.Cartesian3.fromDegrees(
        labelPoint.lng,
        labelPoint.lat,
        groundModel.zoneHeight(maxAltitude),
      ),
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(
          Cesium.Cartesian3.fromDegreesArray(
            coordinates.flatMap((c) => [c.lng, c.lat]),
          ),
          zone.holes?.map(
            (hole) =>
              new Cesium.PolygonHierarchy(
                Cesium.Cartesian3.fromDegreesArray(
                  hole.flatMap((c) => [c.lng, c.lat]),
                ),
              ),
          ),
        ),
        // Zone altitudes are in feet AMSL; Cesium heights are in meters
        // above the ellipsoid.
        height: groundModel.zoneHeight(minAltitude),
        extrudedHeight: groundModel.zoneHeight(maxAltitude),
        material: new Cesium.ColorMaterialProperty(
          new Cesium.CallbackProperty(() => record.fill, false),
        ),
        outline: true,
        outlineColor: new Cesium.CallbackProperty(() => record.outline, false),
      },
      label: {
        font: "12px sans-serif",
        showBackground: true,
        backgroundColor: Cesium.Color.BLACK.withAlpha(0.55),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -6),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    entity.show = zonesVisible;
    const record: ZoneRecord = {
      zone,
      entity,
      aircraftStates: new Map(),
      baseFill: Cesium.Color.TRANSPARENT,
      view: "away",
      fill: Cesium.Color.TRANSPARENT,
      outline: Cesium.Color.TRANSPARENT,
    };
    for (const [id, track] of tracks) {
      if (track.lastReport) evaluateZone(record, id, track.lastReport);
    }
    styleZone(record);
    return record;
  }

  // Syncs the scene with a zone list: adds new zones, rebuilds only the ones
  // whose definition changed (a new object for the same id) and removes the
  // ones that are gone.
  function setZones(zones: FlightZone[]) {
    const ids = new Set(zones.map((zone) => zone.id));
    for (const [id, record] of zoneRecords) {
      if (ids.has(id)) continue;
      viewer.entities.remove(record.entity);
      zoneRecords.delete(id);
    }
    for (const zone of zones) {
      const existing = zoneRecords.get(zone.id);
      if (existing?.zone === zone) continue;
      if (existing) viewer.entities.remove(existing.entity);
      zoneRecords.set(zone.id, createZone(zone));
    }
  }

  // The home aerodrome: runway, circuit and reference point, draped on the
  // ground. Rebuilt when the layout changes; hidden as a whole on request.
  let airfieldEntities: CesiumModule.Entity[] = [];
  let airfieldVisible = true;

  function setAirfield(layout: AirfieldLayout | null) {
    for (const entity of airfieldEntities) viewer.entities.remove(entity);
    airfieldEntities = [];
    if (!layout) return;

    // On the measured aerodrome surface, not clampToGround: draped lines are
    // built in a Cesium worker that fetches
    // Assets/approximateTerrainHeights.json, and when the server refuses that
    // request the whole scene stops with a render error. Hidden until the
    // surface is measured.
    const toDegrees = (points: Array<{ lat: number; lng: number }>) => {
      let builtFor: number | null = null;
      let positions: CesiumModule.Cartesian3[] = [];
      return new Cesium.CallbackProperty(() => {
        const groundM = groundModel.aerodromeGroundM;
        if (groundM === null || groundM === undefined) return [];
        if (builtFor !== groundM) {
          builtFor = groundM;
          positions = Cesium.Cartesian3.fromDegreesArrayHeights(
            points.flatMap((p) => [p.lng, p.lat, groundM + SURFACE_LIFT_M]),
          );
        }
        return positions;
      }, false);
    };

    const thresholds = layout.runwayThresholds;
    if (thresholds.length >= 2) {
      airfieldEntities.push(
        viewer.entities.add({
          name: `${layout.icao} runway`,
          polyline: {
            positions: toDegrees(thresholds.map((t) => t.threshold)),
            width: RUNWAY_WIDTH_PX,
            material:
              Cesium.Color.fromCssColorString("#e5e7eb").withAlpha(0.85),
            depthFailMaterial:
              Cesium.Color.fromCssColorString("#e5e7eb").withAlpha(0.85),
          },
        }),
      );
    }
    for (const { designator, threshold } of thresholds) {
      airfieldEntities.push(
        viewer.entities.add({
          name: `RWY ${designator}`,
          position: Cesium.Cartesian3.fromDegrees(threshold.lng, threshold.lat),
          label: {
            text: designator,
            font: "bold 12px monospace",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.BLACK.withAlpha(0.6),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            // Only up close: from the overview they sat on the OMEF,
            // zone and aircraft labels.
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
              0,
              8_000,
            ),
          },
        }),
      );
    }

    if (layout.circuitPattern.length >= 2) {
      airfieldEntities.push(
        viewer.entities.add({
          name: `${layout.icao} circuit`,
          polyline: {
            positions: toDegrees(layout.circuitPattern),
            width: 2,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString("#38bdf8"),
              dashLength: 16,
            }),
            depthFailMaterial: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString("#38bdf8"),
              dashLength: 16,
            }),
          },
        }),
      );
    }

    const { lat, lng } = layout.referencePoint;
    airfieldEntities.push(
      viewer.entities.add({
        name: layout.icao,
        position: Cesium.Cartesian3.fromDegrees(lng, lat),
        point: {
          pixelSize: 7,
          color: Cesium.Color.fromCssColorString("#38bdf8"),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1.5,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: layout.icao,
          font: "bold 12px sans-serif",
          showBackground: true,
          backgroundColor: Cesium.Color.BLACK.withAlpha(0.6),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      }),
    );
    setAirfieldVisible(airfieldVisible);
  }

  function setAirfieldVisible(visible: boolean) {
    airfieldVisible = visible;
    for (const entity of airfieldEntities) entity.show = visible;
  }

  let zonesVisible = true;
  function setZonesVisible(visible: boolean) {
    zonesVisible = visible;
    for (const record of zoneRecords.values()) record.entity.show = visible;
  }

  // Off: only the last few minutes of each aircraft's route are drawn; the
  // history, frozen routes and gap lines show with "Full track".
  let fullTrack = false;
  function setFullTrack(full: boolean) {
    fullTrack = full;
    for (const segments of trailSegments.values()) {
      for (const { entity } of segments) entity.show = full;
    }
    for (const gaps of trailGaps.values()) {
      for (const entity of gaps) entity.show = full;
    }
    for (const track of tracks.values()) {
      for (const entity of track.gapEntities) entity.show = full;
    }
  }

  // Route history from the API, drawn under the live path: one polyline per
  // run of points with the same color, so warnings show up on the route.
  type TrailSegment = {
    entity: CesiumModule.Entity;
    /** Status color, or null for the default (selected / unselected) one. */
    color: string | null;
  };
  const trailSegments = new Map<string, TrailSegment[]>();
  const trailGaps = new Map<string, CesiumModule.Entity[]>();
  // Trail entity -> aircraft id, so clicking a route selects its aircraft.
  const trailOwners = new Map<CesiumModule.Entity, string>();

  function trailSegmentColor(aircraftId: string, color: string | null) {
    if (color) return Cesium.Color.fromCssColorString(color);
    return aircraftId === selectedId ? selectedTrailColor : trailColor;
  }

  function clearTrail(id: string) {
    for (const { entity } of trailSegments.get(id) ?? []) {
      viewer.entities.remove(entity);
      trailOwners.delete(entity);
    }
    trailSegments.delete(id);
    for (const entity of trailGaps.get(id) ?? []) {
      viewer.entities.remove(entity);
      trailOwners.delete(entity);
    }
    trailGaps.delete(id);
  }

  /** Where the drawn path begins: after the latest gap, or the flight start. */
  function pathStartOf(track: AircraftTrack) {
    const { flightStart, pathStart } = track;
    if (!pathStart) return flightStart ?? undefined;
    if (!flightStart) return pathStart;
    return Cesium.JulianDate.greaterThan(pathStart, flightStart) ? pathStart : flightStart;
  }

  const DASH_LENGTH_PX = 14;

  function gapLine(
    from: CesiumModule.Cartesian3,
    to: CesiumModule.Cartesian3,
    reason: keyof typeof GAP_COLORS,
    onGround: boolean,
  ) {
    // Not clampToGround (see SURFACE_LIFT_M): both ends are on the ground
    // model already when on the ground.
    const material = new Cesium.PolylineDashMaterialProperty({
      color: Cesium.Color.fromCssColorString(GAP_COLORS[reason]).withAlpha(0.8),
      dashLength: DASH_LENGTH_PX,
    });
    return viewer.entities.add({
      polyline: {
        positions: [from, to],
        width: 3,
        arcType: Cesium.ArcType.NONE,
        material,
        depthFailMaterial: onGround ? material : undefined,
      },
    });
  }

  function addGapLine(
    track: AircraftTrack,
    id: string,
    from: CesiumModule.Cartesian3,
    to: CesiumModule.Cartesian3,
    reason: keyof typeof GAP_COLORS,
    onGround: boolean,
  ) {
    if (track.flightStart === null) return;
    const entity = gapLine(from, to, reason, onGround);
    entity.show = fullTrack;
    trailOwners.set(entity, id);
    track.gapEntities.push(entity);
  }

  /** The live route drawn so far, kept as a polyline once the path restarts. */
  function freezePath(track: AircraftTrack) {
    if (track.flightStart === null) return;
    const end = track.lastSample;
    let start = pathStartOf(track) ?? Cesium.JulianDate.addSeconds(end, -60 * 60, new Cesium.JulianDate());
    if (Cesium.JulianDate.lessThan(start, track.firstSample)) start = track.firstSample;
    const span = Cesium.JulianDate.secondsDifference(end, start);
    if (!(span > 0)) return;
    const positions: CesiumModule.Cartesian3[] = [];
    const at = new Cesium.JulianDate();
    for (let s = 0; s < span; s++) {
      const p = track.position.getValue(Cesium.JulianDate.addSeconds(start, s, at));
      if (p) positions.push(p);
    }
    const last = track.position.getValue(end);
    if (last) positions.push(last);
    if (positions.length < 2) return;
    const entity = viewer.entities.add({
      // The path's own material, so selecting the aircraft recolors it too.
      polyline: { positions, width: 6, material: track.trail },
      show: fullTrack,
    });
    trailOwners.set(entity, track.entity.id);
    track.gapEntities.push(entity);
  }

  function clearGaps(track: AircraftTrack) {
    for (const entity of track.gapEntities) {
      viewer.entities.remove(entity);
      trailOwners.delete(entity);
    }
    track.gapEntities = [];
    track.pathStart = null;
  }

  function setTrail(id: string, points: AircraftTrailPoint[]) {
    clearTrail(id);
    const segments: TrailSegment[] = [];
    // Dashed lines across the gaps; not recolored on selection.
    const gaps: CesiumModule.Entity[] = [];
    let run: AircraftTrailPoint[] = [];
    let runColor: string | null = null;
    let runOnGround = false;

    const flush = () => {
      if (run.length < 2) return;
      const entity = viewer.entities.add({
        polyline: {
          positions: run.map((p) =>
            Cesium.Cartesian3.fromDegrees(
              p.lng,
              p.lat,
              toHeight(p.lat, p.lng, p.altitude, p.status === "onGround"),
            ),
          ),
          width: 6,
          // Taxiing: toHeight puts it on the measured surface (runway,
          // apron) rather than at GPS height, which is meters off near the
          // ground. Not clampToGround (see SURFACE_LIFT_M); depthFailMaterial
          // shows it where the 3D tiles cover it.
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.2,
            color: trailSegmentColor(id, runColor),
          }),
          depthFailMaterial: runOnGround
            ? new Cesium.PolylineGlowMaterialProperty({
                glowPower: 0.2,
                color: trailSegmentColor(id, runColor),
              })
            : undefined,
        },
      });
      trailOwners.set(entity, id);
      segments.push({ entity, color: runColor });
    };

    for (const point of points) {
      const color = TRAIL_STATUS_COLORS[point.status ?? ""] ?? null;
      const onGround = point.status === "onGround";
      const previous = run.at(-1);
      if (
        !previous ||
        point.afterGap ||
        point.timestamp - previous.timestamp > TRAIL_GAP_MS
      ) {
        flush();
        if (previous) {
          const bothOnGround = runOnGround && onGround;
          const entity = gapLine(
            Cesium.Cartesian3.fromDegrees(
              previous.lng,
              previous.lat,
              toHeight(previous.lat, previous.lng, previous.altitude, runOnGround),
            ),
            Cesium.Cartesian3.fromDegrees(
              point.lng,
              point.lat,
              toHeight(point.lat, point.lng, point.altitude, onGround),
            ),
            previous.status === "gpsLost" || point.status === "gpsLost" ? "gpsLost" : "noData",
            bothOnGround,
          );
          trailOwners.set(entity, id);
          gaps.push(entity);
        }
        run = [point];
        runColor = color;
        runOnGround = onGround;
      } else if (color !== runColor || onGround !== runOnGround) {
        // Start the next part where this one ends, so the line is unbroken.
        flush();
        run = [previous, point];
        runColor = color;
        runOnGround = onGround;
      } else {
        run.push(point);
      }
    }
    flush();
    for (const { entity } of segments) entity.show = fullTrack;
    for (const entity of gaps) entity.show = fullTrack;
    trailSegments.set(id, segments);
    trailGaps.set(id, gaps);
  }

  function recolorTrail(id: string | null) {
    if (id === null) return;
    for (const { entity, color } of trailSegments.get(id) ?? []) {
      entity.polyline!.material = new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.2,
        color: trailSegmentColor(id, color),
      });
    }
  }

  let markerEntities: CesiumModule.Entity[] = [];

  function setMarkers(markers: MapMarker[]) {
    for (const entity of markerEntities) viewer.entities.remove(entity);
    markerEntities = markers.map((marker) => {
      // Drawn by the browser, not a Cesium label, so Arabic reads right.
      const text = createTextImage(marker.label);
      return viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(
          marker.lng,
          marker.lat,
          toHeight(marker.lat, marker.lng, marker.altitude),
        ),
        point: {
          pixelSize: 9,
          color: Cesium.Color.fromCssColorString(marker.color),
          outlineColor: Cesium.Color.BLACK.withAlpha(0.7),
          outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        billboard: {
          image: text.canvas,
          width: text.width,
          height: text.height,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          // Labels only up close, so they don't clutter the overview.
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(
            0,
            15_000,
          ),
        },
      });
    });

    // Events on or near the ground (takeoff, landing, signal lost while
    // parked...) go on the surface actually there, next to the aircraft,
    // instead of under or above it.
    const entities = markerEntities;
    markers.forEach((marker, index) => {
      const estimate = toHeight(marker.lat, marker.lng, marker.altitude);
      sampleGround(marker.lat, marker.lng).then((ground) => {
        // Replaced meanwhile, or clearly in the air.
        if (ground === undefined || markerEntities !== entities) return;
        if (estimate - ground > MARKER_GROUND_SNAP_M) return;
        entities[index].position = new Cesium.ConstantPositionProperty(
          Cesium.Cartesian3.fromDegrees(marker.lng, marker.lat, ground),
        );
      });
    });
  }

  function flyTo(point: { lat: number; lng: number; altitude: number }) {
    cameraMode = "free";
    releaseChase();
    camera.flyToBoundingSphere(
      new Cesium.BoundingSphere(
        Cesium.Cartesian3.fromDegrees(
          point.lng,
          point.lat,
          toHeight(point.lat, point.lng, point.altitude),
        ),
      ),
      {
        duration: 1.2,
        offset: new Cesium.HeadingPitchRange(
          camera.heading,
          Cesium.Math.toRadians(OVERVIEW_PITCH_DEG),
          FLY_TO_RANGE_M,
        ),
      },
    );
  }

  /** `uri` may be a blob URL of `modelUrl`, which keys MODEL_SETTINGS. */
  function showModel(track: AircraftTrack, uri: string, modelUrl = uri) {
    const settings = modelSettingsFor(modelUrl);
    track.modelSettings = settings;
    // Where its lights and propeller are, read from the model file.
    track.modelPoints = null;
    loadModelPoints(Cesium, modelUrl).then((points) => {
      if (track.modelSettings === settings) track.modelPoints = points;
    });
    track.entity.model = new Cesium.ModelGraphics({
      uri,
      scale: track.modelScale ?? settings.scale,
      minimumPixelSize: settings.minimumPixelSize,
      maximumScale: settings.maximumScale,
      heightReference: groundReference(track),
      shadows: Cesium.ShadowMode.ENABLED,
      // Signal lost in the air: a light ghost at the last known position.
      color: new Cesium.CallbackProperty(
        () => (isGhost(track) ? ghostColor : Cesium.Color.WHITE),
        false,
      ),
      colorBlendMode: Cesium.ColorBlendMode.MIX,
      colorBlendAmount: new Cesium.CallbackProperty(
        () => (isGhost(track) ? 0.3 : 0),
        false,
      ),
      nodeTransformations: new Cesium.PropertyBag({
        [PROPELLER_NODE]: new Cesium.NodeTransformationProperty({
          rotation: new Cesium.CallbackProperty(
            (time) => propellerRotation(track, time!),
            false,
          ),
        }),
      }),
    });
  }

  const propellerScratch = new Cesium.Quaternion();
  /** Turns the propeller while the engine runs (stops with the clock). */
  function propellerRotation(
    track: AircraftTrack,
    time: CesiumModule.JulianDate,
  ) {
    if (
      isStale(track) ||
      (track.engine.getValue(playbackTime(track, time)) ?? 0) < 0.5
    ) {
      return Cesium.Quaternion.IDENTITY;
    }
    const angle =
      (time.secondsOfDay * PROPELLER_RAD_PER_S) % Cesium.Math.TWO_PI;
    return Cesium.Quaternion.fromAxisAngle(
      Cesium.Cartesian3.UNIT_X,
      angle,
      propellerScratch,
    );
  }

  // On the ground, Cesium puts the model on the actual surface under it
  // (terrain or 3D tiles, at their current detail). The height measured at
  // the aerodrome reference point can be a meter or two off elsewhere on the
  // field, which buried the aircraft once the tiles got detailed up close.
  function groundReference(track: AircraftTrack) {
    return new Cesium.CallbackProperty(
      (time) =>
        (track.ground.getValue(playbackTime(track, time!)) ?? 0) >= 0.5
          ? Cesium.HeightReference.CLAMP_TO_GROUND
          : Cesium.HeightReference.NONE,
      false,
    );
  }

  // Gives one aircraft its model. Aircraft may share a model or each have
  // their own; a model that cannot be loaded is replaced by the default one.
  // Any model (e.g. uploaded) is first lifted so its wheels are on its
  // origin, which Cesium puts on the runway; see lib/aircraft/glb-ground.ts.
  function setTrackModel(
    track: AircraftTrack,
    modelUrl: string | undefined,
    modelScale: number | undefined,
  ) {
    track.modelUrl = modelUrl;
    track.modelScale = modelScale;
    if (!modelUrl) {
      showModel(track, DEFAULT_AIRCRAFT_MODEL_URL);
      return;
    }
    // A new aircraft shows the default model until its own is ready.
    if (!track.entity.model) showModel(track, DEFAULT_AIRCRAFT_MODEL_URL);
    groundedModelUrl(modelUrl).then((uri) => {
      if (
        viewer.isDestroyed() ||
        track.modelUrl !== modelUrl ||
        track.modelScale !== modelScale
      ) {
        return;
      }
      if (uri) showModel(track, uri, modelUrl);
      else showModel(track, DEFAULT_AIRCRAFT_MODEL_URL);
    });
  }

  function createTrack(update: AircraftUpdate): AircraftTrack {
    // Each position carries its velocity (from speed, heading and climb
    // rate), so the aircraft follows smooth curves between positions
    // (cubic Hermite) instead of turning sharply at each one.
    const position = new Cesium.SampledPositionProperty(undefined, 1);
    position.setInterpolationOptions({
      interpolationAlgorithm: Cesium.HermitePolynomialApproximation,
      interpolationDegree: 3,
    });
    position.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    position.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;

    const orientation = new Cesium.SampledProperty(Cesium.Quaternion);
    orientation.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    orientation.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;

    const ground = new Cesium.SampledProperty(Number);
    ground.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    ground.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;

    const engine = new Cesium.SampledProperty(Number);
    engine.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    engine.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;

    const trail = new Cesium.PolylineGlowMaterialProperty({
      glowPower: 0.2,
      color: update.id === selectedId ? selectedTrailColor : trailColor,
    });

    // The samples, played back `track.delay` seconds late.
    const drawnPosition = new Cesium.CallbackPositionProperty(
      (time, result) => position.getValue(playbackTime(track, time!), result),
      false,
    );

    const entity = viewer.entities.add({
      id: update.id,
      name: update.name ?? update.id,
      position: drawnPosition,
      orientation: new Cesium.CallbackProperty(
        (time, result) =>
          orientation.getValue(playbackTime(track, time!), result),
        false,
      ),
      label: {
        text: update.callsign ?? update.name ?? update.id,
        font: "12px monospace",
        showBackground: true,
        backgroundColor: Cesium.Color.BLACK.withAlpha(0.55),
        pixelOffset: new Cesium.Cartesian2(0, -44),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    /** Seconds of route since the path (re)started, at clock time `time`. */
    const routeSpanS = (time: CesiumModule.JulianDate) => {
      const start = pathStartOf(track);
      return start
        ? Math.max(0, Cesium.JulianDate.secondsDifference(time, start))
        : 60 * 60;
    };
    // Travelled route, 3D, drawn from the samples up to where the model is.
    const pathEntity = viewer.entities.add({
      position,
      path: {
        // Ends where the model is, and never past the newest sample (see
        // playbackTime).
        leadTime: new Cesium.CallbackProperty(
          (time) =>
            Math.min(
              -track.delay,
              Cesium.JulianDate.secondsDifference(track.lastSample, time!),
            ),
          false,
        ),
        // Only the flight in progress; nothing once it has ended.
        show: new Cesium.CallbackProperty(
          () => track.flightStart !== null,
          false,
        ),
        trailTime: new Cesium.CallbackProperty(
          (time) =>
            fullTrack
              ? routeSpanS(time!)
              : Math.min(routeSpanS(time!), RECENT_BRIGHT_S),
          false,
        ),
        width: 6,
        resolution: 1,
        material: trail,
      },
    });
    trailOwners.set(pathEntity, update.id);
    // Older part of the recent track, faint, so it fades out behind.
    const tailColor = new Cesium.Color();
    const tailEntity = viewer.entities.add({
      position,
      path: {
        leadTime: new Cesium.CallbackProperty(
          (time) =>
            Math.min(
              -track.delay,
              Cesium.JulianDate.secondsDifference(track.lastSample, time!),
            ),
          false,
        ),
        show: new Cesium.CallbackProperty(
          () => track.flightStart !== null && !fullTrack,
          false,
        ),
        trailTime: new Cesium.CallbackProperty(
          (time) => Math.min(routeSpanS(time!), RECENT_TRAIL_S),
          false,
        ),
        width: 4,
        resolution: 1,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.2,
          color: new Cesium.CallbackProperty(
            (time) =>
              Cesium.Color.clone(
                trail.color?.getValue(time!) ?? trailColor,
                tailColor,
              ).withAlpha(RECENT_TAIL_ALPHA, tailColor),
            false,
          ),
        }),
      },
    });
    trailOwners.set(tailEntity, update.id);

    // How old the newest fix is (network + a stalled upload), under the
    // model once it is more than a few seconds old.
    let ageShown = -1;
    let ageText = "";
    // Billboards drawn by the browser rather than labels, so translated
    // (Arabic) text is shaped correctly; see createTextImage.
    const ageImage = () => {
      const seconds = fixAgeS(track);
      if (seconds !== ageShown) {
        ageShown = seconds;
        ageText = labels.dataAge(seconds);
      }
      return cachedTextImage(ageText, {
        background:
          seconds > DATA_AGE_ALERT_S ? DATA_AGE_ALERT_BACKGROUND : DATA_AGE_BACKGROUND,
      });
    };
    const ageEntity = viewer.entities.add({
      position: drawnPosition,
      billboard: {
        ...textBillboard(ageImage),
        // Not on an aircraft parked with old data (the panel says "Last
        // known"): it isn't delayed, it has stopped reporting. In the air
        // it stays, as the age of the last known position.
        show: new Cesium.CallbackProperty(
          () =>
            fixAgeS(track) > DATA_AGE_NOTICE_S &&
            !(
              isStale(track) &&
              (track.ground.getValue(track.lastSample) ?? 0) >= 0.5
            ),
          false,
        ),
        pixelOffset: new Cesium.Cartesian2(0, 30),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
    const gpsLostEntity = viewer.entities.add({
      position: drawnPosition,
      billboard: {
        ...textBillboard(() =>
          cachedTextImage(labels.gpsLost, { fontSize: 12, color: GPS_LOST_COLOR }),
        ),
        show: new Cesium.CallbackProperty(() => track.gpsLost, false),
        pixelOffset: new Cesium.Cartesian2(0, -24),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // A thin line from the aircraft down to the ground, in the air, so its
    // height reads at a glance from any angle.
    const dropTop = new Cesium.Cartesian3();
    const dropCartographic = new Cesium.Cartographic();
    const dropLineEntity = viewer.entities.add({
      polyline: {
        positions: new Cesium.CallbackProperty((time) => {
          const top = position.getValue(playbackTime(track, time!), dropTop);
          if (!top) return [];
          const at = Cesium.Cartographic.fromCartesian(
            top,
            undefined,
            dropCartographic,
          );
          if (!at) return [];
          const groundM =
            groundModel.aerodromeGroundM ??
            at.height - (track.lastAglFt ?? 0) * FEET_TO_METERS;
          return [
            Cesium.Cartesian3.clone(top),
            Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM),
          ];
        }, false),
        show: new Cesium.CallbackProperty(
          (time) =>
            (track.ground.getValue(playbackTime(track, time!)) ?? 1) < 0.5 &&
            (track.lastAglFt ?? 0) > DROP_LINE_MIN_AGL_FT,
          false,
        ),
        width: 1.5,
        arcType: Cesium.ArcType.NONE,
        material: new Cesium.PolylineDashMaterialProperty({
          color: Cesium.Color.WHITE.withAlpha(0.55),
          dashLength: 8,
        }),
      },
    });

    const track: AircraftTrack = {
      entity,
      pathEntity,
      tailEntity,
      position,
      orientation,
      ground,
      engine,
      trail,
      delay: INITIAL_DELAY_S,
      targetDelay: INITIAL_DELAY_S,
      lastTime: -Infinity,
      firstSample: new Cesium.JulianDate(),
      lastSample: new Cesium.JulianDate(),
      groundState: createGroundStateFilter(),
      altitude: createAltitudeSmoother(),
      attitude: createAttitudeFilter(),
      gpsLost: false,
      ageEntity,
      gpsLostEntity,
      dropLineEntity,
      lastAglFt: undefined,
      flightStart: undefined,
      modelUrl: undefined,
      modelScale: undefined,
      modelSettings: DEFAULT_MODEL_SETTINGS,
      modelPoints: null,
      removeLights: () => {},
      lastPoint: Cesium.Cartesian3.ZERO,
      gapEntities: [],
      pathStart: null,
      lastHeading: 0,
      lastReport: undefined,
    };
    // Navigation lights, strobe and propeller disc while the engine runs
    // (not on a ghost at its last known position).
    track.removeLights = addModelLights(
      Cesium,
      viewer,
      entity,
      () => track.modelPoints,
      () => ({
        ...track.modelSettings,
        scale: track.modelScale ?? track.modelSettings.scale,
      }),
      (time) =>
        (track.engine.getValue(playbackTime(track, time)) ?? 0) >= 0.5 && !isGhost(track),
    );
    setTrackModel(track, update.modelUrl, update.modelScale);
    return track;
  }

  // Follow camera: each frame, look at the selected aircraft from behind,
  // easing round after its turns instead of snapping to every heading.
  const chase = {
    range: CHASE_RANGE_M,
    pitch: Cesium.Math.toRadians(CHASE_PITCH_DEG),
    /** The aircraft's heading, eased so the camera swings smoothly. */
    heading: undefined as number | undefined,
    /** How far the user has turned the camera round the aircraft. */
    orbit: 0,
    /** Camera heading set last frame, to see how much the user turned it. */
    applied: 0,
    /** True once the camera is locked onto the aircraft. */
    locked: false,
  };
  const chaseTarget = new Cesium.Cartesian3();
  const chaseEnu = new Cesium.Matrix4();
  const chaseLocal = new Cesium.Cartesian3();
  const chaseTime = new Cesium.JulianDate();
  const chaseCartographic = new Cesium.Cartographic();

  // Zoom / rotate still to play from the on-map buttons: zoom in steps
  // (+ = closer), rotation in radians (+ = view turns right).
  const nudge = { zoom: 0, rotate: 0 };
  const nudgePivot = new Cesium.Cartesian3();
  const nudgeEnu = new Cesium.Matrix4();
  const screenCenter = new Cesium.Cartesian2();

  /** Queues a zoom (+ in, - out) and/or turn (+ right, - left) in steps. */
  function nudgeCamera({ zoom = 0, rotate = 0 }: CameraNudge) {
    nudge.zoom += zoom;
    nudge.rotate += Cesium.Math.toRadians(rotate * ROTATE_STEP_DEG);
  }

  /** The part of the queued zoom / rotation to apply this frame. */
  function takeNudge(dt: number) {
    if (nudge.zoom === 0 && nudge.rotate === 0) return undefined;
    const ease = 1 - Math.exp(-dt / NUDGE_EASE_TIME_S);
    const step = { zoom: nudge.zoom * ease, rotate: nudge.rotate * ease };
    nudge.zoom -= step.zoom;
    nudge.rotate -= step.rotate;
    // Close enough: finish instead of creeping forever.
    if (Math.abs(nudge.zoom) < 1e-3 && Math.abs(nudge.rotate) < 1e-4) {
      step.zoom += nudge.zoom;
      step.rotate += nudge.rotate;
      nudge.zoom = 0;
      nudge.rotate = 0;
    }
    return step;
  }

  /** Range factor for a zoom of `steps` (> 1 = closer). */
  function zoomFactor(steps: number) {
    return ZOOM_STEP_FACTOR ** steps;
  }

  /** What the free camera looks at: the scene at the centre of the view. */
  function viewPivot() {
    const canvas = scene.canvas;
    screenCenter.x = canvas.clientWidth / 2;
    screenCenter.y = canvas.clientHeight / 2;
    if (scene.pickPositionSupported) {
      const picked = scene.pickPosition(screenCenter, nudgePivot);
      if (picked) return picked;
    }
    const onEllipsoid = camera.pickEllipsoid(
      screenCenter,
      scene.globe.ellipsoid,
      nudgePivot,
    );
    if (onEllipsoid) return onEllipsoid;
    // Looking at the sky: turn and zoom about a point ahead.
    return Cesium.Cartesian3.add(
      camera.positionWC,
      Cesium.Cartesian3.multiplyByScalar(
        camera.directionWC,
        Math.max(camera.positionCartographic.height, 1_000),
        nudgePivot,
      ),
      nudgePivot,
    );
  }

  /** Free camera: turn round, and move toward, what is in the middle. */
  function applyFreeNudge(step: { zoom: number; rotate: number }) {
    const pivot = viewPivot();
    if (step.rotate !== 0) {
      // Orbit the pivot about its vertical, so the view turns in place.
      Cesium.Transforms.eastNorthUpToFixedFrame(pivot, undefined, nudgeEnu);
      camera.lookAtTransform(nudgeEnu);
      camera.rotateLeft(step.rotate);
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
    if (step.zoom !== 0) {
      const distance = Cesium.Cartesian3.distance(camera.positionWC, pivot);
      const target = Cesium.Math.clamp(
        distance / zoomFactor(step.zoom),
        MIN_ZOOM_DISTANCE_M,
        MAX_ZOOM_DISTANCE_M,
      );
      camera.moveForward(distance - target);
    }
  }

  /** Where an aircraft is drawn `offsetS` seconds from `time`. */
  function positionAround(
    track: AircraftTrack,
    time: CesiumModule.JulianDate,
    offsetS: number,
    result: CesiumModule.Cartesian3,
  ) {
    Cesium.JulianDate.addSeconds(time, offsetS, chaseTime);
    return track.position.getValue(playbackTime(track, chaseTime), result);
  }

  /** Direction the aircraft moves at `time`, radians clockwise from north. */
  function movingHeading(track: AircraftTrack, time: CesiumModule.JulianDate) {
    const before = positionAround(track, time, -1.5, new Cesium.Cartesian3());
    const after = positionAround(track, time, 1.5, new Cesium.Cartesian3());
    if (!before || !after || Cesium.Cartesian3.distance(before, after) < 1) {
      return undefined; // Standing still: keep the current heading.
    }
    Cesium.Transforms.eastNorthUpToFixedFrame(before, undefined, chaseEnu);
    Cesium.Matrix4.inverseTransformation(chaseEnu, chaseEnu);
    const local = Cesium.Matrix4.multiplyByPoint(chaseEnu, after, chaseLocal);
    return Math.atan2(local.x, local.y);
  }

  let lastChaseFrame = performance.now();
  const removeChaseListener = scene.preUpdate.addEventListener(() => {
    const frame = performance.now();
    const dt = Math.min((frame - lastChaseFrame) / 1000, 1);
    lastChaseFrame = frame;
    const step = takeNudge(dt);
    if (cameraMode !== "follow") {
      if (step) applyFreeNudge(step);
      return;
    }
    const track = selectedId === null ? undefined : tracks.get(selectedId);
    const target = track?.entity.position?.getValue(
      clock.currentTime,
      chaseTarget,
    );
    if (!track || !target) return;
    // A wrong position (bad fix, model not placed yet) must not take the
    // camera under the ground: look at the aerodrome's surface instead.
    const groundM = groundModel.aerodromeGroundM;
    if (groundM !== undefined) {
      const at = Cesium.Cartographic.fromCartesian(target, undefined, chaseCartographic);
      if (at && at.height < groundM - CHASE_MAX_BELOW_GROUND_M) {
        Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM, undefined, target);
      }
    }

    if (chase.locked) {
      // Keep what the user did with the mouse since the last frame.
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
      // Dragging left / right turns the camera round the aircraft; keep
      // that angle while following.
      chase.orbit = Cesium.Math.negativePiToPi(
        chase.orbit +
          Cesium.Math.negativePiToPi(camera.heading - chase.applied),
      );
    }

    if (step) {
      // The buttons zoom and turn round the aircraft, like the mouse.
      chase.range = Cesium.Math.clamp(
        chase.range / zoomFactor(step.zoom),
        CHASE_MIN_RANGE_M,
        CHASE_MAX_RANGE_M,
      );
      chase.orbit = Cesium.Math.negativePiToPi(chase.orbit + step.rotate);
    }

    chase.heading ??= Cesium.Math.toRadians(track.lastHeading);
    const heading = movingHeading(track, clock.currentTime);
    if (heading !== undefined) {
      const ease = 1 - Math.exp(-dt / CHASE_TURN_TIME_S);
      chase.heading +=
        Cesium.Math.negativePiToPi(heading - chase.heading) * ease;
    }

    chase.applied = chase.heading + chase.orbit;
    camera.lookAt(
      target,
      new Cesium.HeadingPitchRange(chase.applied, chase.pitch, chase.range),
    );
    chase.locked = true;
  });

  /** Lets the camera move freely again. */
  function releaseChase() {
    if (chase.locked) camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    chase.locked = false;
    chase.heading = undefined;
    chase.orbit = 0;
  }

  function followSelectedAircraft() {
    // The preUpdate listener takes over; start behind the new aircraft.
    chase.heading = undefined;
    chase.orbit = 0;
  }

  /** The aircraft's label: name, and in the air its altitude and height. */
  function setAircraftLabel(
    track: AircraftTrack,
    update: AircraftUpdate,
    onGround: boolean,
    altitudeFt: number,
  ) {
    const parts = [update.callsign ?? update.name ?? update.id];
    if (!onGround) {
      parts.push(`${feet.format(altitudeFt)} ft`);
      const agl = update.details?.heightAglFt;
      if (agl != null) parts.push(`${feet.format(agl)} AGL`);
    }
    const text = parts.join(" · ");
    const label = track.entity.label!;
    label.text = new Cesium.ConstantProperty(text);
    label.fillColor = new Cesium.ConstantProperty(
      track.gpsLost ? gpsLostColor : Cesium.Color.WHITE,
    );
  }

  function updateAircraft(update: AircraftUpdate) {
    const timeMs = update.timestamp ?? nowMs();
    const valid = isValidFix({ altitudeFt: update.altitude });

    let track = tracks.get(update.id);
    const isNew = !track;
    if (!track) {
      // Nothing to place yet: wait for a fix with GPS.
      if (!valid) return;
      track = createTrack(update);
      tracks.set(update.id, track);
    } else {
      // Updates may omit the model fields; only a different value changes it.
      const modelUrl = update.modelUrl ?? track.modelUrl;
      const modelScale = update.modelScale ?? track.modelScale;
      if (modelUrl !== track.modelUrl || modelScale !== track.modelScale) {
        setTrackModel(track, modelUrl, modelScale);
      }
    }

    // Repeated or out-of-order positions (polling returns the same one
    // until the tracker reports again) change nothing.
    if (timeMs <= track.lastTime) return;

    // No GPS fix: the tracker repeats the last lat/lon with altitude 0.
    // Hold the last good position and say so on the aircraft.
    if (!valid) {
      if (!track.gpsLost) {
        track.gpsLost = true;
        const last = track.lastReport ?? update;
        setAircraftLabel(track, last, false, last.altitude);
      }
      return;
    }
    const gpsRegained = track.gpsLost;
    track.gpsLost = false;

    // The tracker's extra event records, a fraction of a second after the
    // periodic one, only make the curve stutter.
    if (!isNew && timeMs - track.lastTime < MIN_FIX_INTERVAL_MS) {
      if (gpsRegained) setAircraftLabel(track, update, false, update.altitude);
      return;
    }

    const time = Cesium.JulianDate.fromDate(new Date(timeMs));
    const dt = (timeMs - track.lastTime) / 1000;
    const continues = dt <= MAX_GAP_S;
    // More than 10 s without a fix (API: afterGap): not joined up smoothly.
    const afterGap = !isNew && continues && (update.afterGap ?? false);
    // Across a gap the route is not known: the live route so far is frozen,
    // a dashed line joins it to the new position (below), and the path
    // starts again here.
    const gapFrom =
      !isNew && (afterGap || !continues)
        ? Cesium.Cartesian3.clone(track.lastPoint)
        : null;
    const gapFromGround = track.lastAglFt === 0;
    if (gapFrom) freezePath(track);

    if (!continues && !isNew) {
      // Signal was lost for a while: start over at the new position rather
      // than sliding across the gap.
      const before = new Cesium.TimeInterval({
        start: Cesium.JulianDate.fromDate(new Date(0)),
        stop: time,
        isStopIncluded: false,
      });
      track.position.removeSamples(before);
      track.orientation.removeSamples(before);
      track.ground.removeSamples(before);
      track.engine.removeSamples(before);
      Cesium.JulianDate.clone(time, track.firstSample);
      track.groundState = createGroundStateFilter();
      track.altitude = createAltitudeSmoother();
      track.attitude = createAttitudeFilter();
    } else if (afterGap) {
      // Hold at the last fix until just before this one, then move: a curve
      // across the gap would invent a path. The gap is missing data, not
      // a slow feed, so the playback delay is left as it is.
      const hold = Cesium.JulianDate.addSeconds(time, -1, new Cesium.JulianDate());
      if (Cesium.JulianDate.greaterThan(hold, track.lastSample)) {
        track.position.addSample(hold, track.lastPoint, [
          hermiteVelocity(Cesium, Cesium.Cartesian3.ZERO),
        ]);
        const attitude = track.orientation.getValue(track.lastSample);
        if (attitude) track.orientation.addSample(hold, attitude);
      }
      track.altitude.reset();
      track.attitude = createAttitudeFilter();
    } else if (continues) {
      // Held at the newest sample (the feed was late): continue from where
      // it is drawn rather than sprinting to where it should be by now. The
      // larger delay then eases off at DELAY_RATE.
      const heldS =
        Cesium.JulianDate.secondsDifference(clock.currentTime, track.lastSample) -
        track.delay;
      if (heldS > 0) {
        track.delay = Math.min(track.delay + heldS, MAX_DELAY_S);
        track.targetDelay = Math.max(track.targetDelay, track.delay);
      }
      // How late this position came: the aircraft must be drawn at least
      // this far behind to have reached the previous one by now. Grow the
      // delay at once, shrink it slowly so one late poll doesn't jerk.
      const need = (nowMs() - track.lastTime) / 1000 + DELAY_MARGIN_S;
      track.targetDelay = Cesium.Math.clamp(
        need > track.targetDelay
          ? need
          : track.targetDelay + (need - track.targetDelay) * DELAY_DECAY,
        MIN_DELAY_S,
        MAX_DELAY_S,
      );
    }

    // On the ground or not, as drawn: from speed and height, not the
    // backend status, which flips at 30 kt on the takeoff roll and a minute
    // after touchdown (see lib/aircraft/motion.ts).
    const heightAglFt = update.details?.heightAglFt;
    const onGround = track.groundState({
      timeMs,
      speedKt: update.speed,
      heightAglFt,
      reportedOnGround: update.onGround ?? false,
    });

    // In the air: height and climb rate smoothed over a few seconds, so the
    // 1 m GPS steps and glitches don't make the model bob or the nose flick.
    let altitudeFt = update.altitude;
    let climbFpm = 0;
    if (onGround) {
      track.altitude.reset();
    } else {
      ({ altitudeFt, climbFpm } = track.altitude.add(timeMs, update.altitude));
    }

    const point = Cesium.Cartesian3.fromDegrees(
      update.lng,
      update.lat,
      toHeight(update.lat, update.lng, altitudeFt, onGround),
    );

    // Attitude: nose along the climb angle, wings banked with the turn rate
    // (above 40 kt in the air only), level on the ground; eased.
    const attitude = track.attitude({
      timeMs,
      speedKt: update.speed,
      headingDeg: update.heading,
      climbFpm,
      onGround,
    });
    const heading = attitude.heading;
    const pitch = update.pitch ?? attitude.pitch;
    const roll = update.roll ?? attitude.roll;
    const moving = update.speed >= MIN_HEADING_SPEED_KT;
    const airborne = !onGround && moving;

    const { headingOffset, pitchOffset, rollOffset } = track.modelSettings;
    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(heading + headingOffset),
      Cesium.Math.toRadians(pitch + pitchOffset),
      Cesium.Math.toRadians(roll + rollOffset),
    );

    // Velocity at this position, for the curve, capped by how far the
    // aircraft actually went.
    const velocity = velocityVector(
      Cesium,
      point,
      heading,
      curveSpeedMps(
        update.speed,
        continues && !isNew
          ? Cesium.Cartesian3.distance(track.lastPoint, point)
          : undefined,
        dt,
      ),
      airborne ? climbFpm * FPM_TO_MPS : 0,
    );

    track.position.addSample(time, point, [hermiteVelocity(Cesium, velocity)]);
    if (gapFrom) {
      addGapLine(
        track,
        update.id,
        gapFrom,
        point,
        gpsRegained ? "gpsLost" : "noData",
        gapFromGround && onGround,
      );
      track.pathStart = Cesium.JulianDate.clone(time);
    }
    if (onGround) settleOnGround(track, time, update.lat, update.lng, velocity);
    track.ground.addSample(time, onGround ? 1 : 0);
    // Without engine data, an aircraft that flies or moves has it running.
    const engineOn = update.details?.engineOn ?? (airborne || moving);
    track.engine.addSample(time, engineOn ? 1 : 0);
    track.orientation.addSample(
      time,
      Cesium.Transforms.headingPitchRollQuaternion(
        point,
        hpr,
        Cesium.Ellipsoid.WGS84,
        northWestUpFrame,
      ),
    );
    track.lastPoint = point;
    track.lastHeading = heading;
    track.lastAglFt = onGround ? 0 : (heightAglFt ?? undefined);
    if (isNew) Cesium.JulianDate.clone(time, track.firstSample);
    Cesium.JulianDate.clone(time, track.lastSample);
    track.lastTime = timeMs;
    track.lastReport = update;
    setAircraftLabel(track, update, onGround, altitudeFt);

    for (const record of zoneRecords.values()) {
      if (evaluateZone(record, update.id, update)) styleZone(record);
    }

    if (isNew && update.id === selectedId && cameraMode === "follow") {
      followSelectedAircraft();
    }
  }

  /**
   * Where the drawn path of an aircraft begins: the start of its flight in
   * progress (Unix ms), null when it isn't flying (no path), or undefined
   * when unknown (the last hour).
   */
  function setFlightStart(id: string, startMs: number | null | undefined) {
    const track = tracks.get(id);
    if (!track) return;
    const next =
      startMs == null ? startMs : Cesium.JulianDate.fromDate(new Date(startMs));
    const same =
      next === track.flightStart ||
      (next && track.flightStart && Cesium.JulianDate.equals(next, track.flightStart));
    // A new flight (or none): the frozen route and gap lines were the last one's.
    if (!same && next !== undefined) clearGaps(track);
    track.flightStart = next;
  }

  function removeAircraft(id: string) {
    const track = tracks.get(id);
    if (!track) return;
    if (id === selectedId && cameraMode === "follow") releaseChase();
    // Removing the entities takes the model, label and path with them.
    viewer.entities.remove(track.entity);
    viewer.entities.remove(track.pathEntity);
    viewer.entities.remove(track.tailEntity);
    viewer.entities.remove(track.ageEntity);
    viewer.entities.remove(track.gpsLostEntity);
    track.removeLights();
    viewer.entities.remove(track.dropLineEntity);
    trailOwners.delete(track.pathEntity);
    trailOwners.delete(track.tailEntity);
    clearGaps(track);
    tracks.delete(id);
    clearTrail(id);
    for (const record of zoneRecords.values()) {
      if (record.aircraftStates.delete(id)) styleZone(record);
    }
  }

  function setSelectedAircraft(id: string | null) {
    if (id !== selectedId) {
      const previous = selectedId === null ? undefined : tracks.get(selectedId);
      if (previous) {
        previous.trail.color = new Cesium.ConstantProperty(trailColor);
      }
      const previousId = selectedId;
      selectedId = id;
      const next = id === null ? undefined : tracks.get(id);
      if (next) {
        next.trail.color = new Cesium.ConstantProperty(selectedTrailColor);
      }
      recolorTrail(previousId);
      recolorTrail(id);
    }
    if (cameraMode === "follow") followSelectedAircraft();
  }

  // Clicking an aircraft (or its trail / label) selects it. Replaces Cesium's
  // own click-to-select and double-click-to-track, which would bypass the UI.
  viewer.screenSpaceEventHandler.removeInputAction(
    Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
  );
  viewer.screenSpaceEventHandler.setInputAction(
    (click: CesiumModule.ScreenSpaceEventHandler.PositionedEvent) => {
      // Drill through, so an aircraft inside or behind a zone volume can
      // still be clicked.
      for (const { id: picked } of scene.drillPick(click.position, 5)) {
        if (!(picked instanceof Cesium.Entity)) continue;
        const id = tracks.has(picked.id) ? picked.id : trailOwners.get(picked);
        if (id) {
          onSelect(id);
          return;
        }
      }
    },
    Cesium.ScreenSpaceEventType.LEFT_CLICK,
  );

  function setCameraMode(mode: CameraMode) {
    if (mode === cameraMode) return;
    cameraMode = mode;
    if (mode === "follow") followSelectedAircraft();
    else releaseChase();
  }

  // Overview of the flight area: looking north at the centre, tilted so the
  // height of zones and the altitude of aircraft are visible.
  function resetCamera(duration = 1.5) {
    cameraMode = "free";
    releaseChase();
    camera.flyToBoundingSphere(
      new Cesium.BoundingSphere(
        Cesium.Cartesian3.fromDegrees(center.lng, center.lat),
      ),
      {
        duration,
        offset: new Cesium.HeadingPitchRange(
          0,
          Cesium.Math.toRadians(OVERVIEW_PITCH_DEG),
          OVERVIEW_RANGE_M,
        ),
      },
    );
  }
  // Open on the flight area instead of the default whole-Earth view.
  resetCamera(0);

  function setPaused(value: boolean) {
    paused = value;
    clock.shouldAnimate = !value;
  }

  /** Backend clock minus this computer's, ms, so "now" matches the data. */
  function setClockOffset(offsetMs: number) {
    clockOffsetMs = offsetMs;
  }

  function setLabels(value: AircraftMapLabels) {
    labels = value;
  }

  function setStaleAfter(seconds: number | undefined) {
    staleAfterS = seconds && seconds > 0 ? seconds : DEFAULT_STALE_AFTER_S;
  }

  function destroy() {
    removeLoadedListener();
    removeZoneFadeListener();
    removeLighting();
    removeChaseListener();
    removeTimeListener();
    viewer.destroy();
  }

  return {
    setLabels,
    setStaleAfter,
    measureGround,
    setClockOffset,
    updateAircraft,
    removeAircraft,
    resetCamera,
    nudgeCamera,
    setZones,
    setAirfield,
    setAirfieldVisible,
    setZonesVisible,
    setFullTrack,
    setTrail,
    setFlightStart,
    setMarkers,
    flyTo,
    setSelectedAircraft,
    setCameraMode,
    setPaused,
    destroy,
  };
}

type AircraftMapProps = {
  /** Centre of the flight area, used for the initial view and Reset. */
  center: { lat: number; lng: number };
  /**
   * Google Maps API key (Map Tiles API) for Google Photorealistic 3D Tiles.
   * Can differ per customer, so each one is billed on their own key. Without
   * it the map falls back to Cesium ion. Read once, when the map is created.
   */
  googleMapsApiKey?: string;
  /** Zones to draw; pass a new array (and new objects for changed zones) to update. */
  zones: FlightZone[];
  /** Home aerodrome to draw; null draws none. */
  airfield: AirfieldLayout | null;
  showAirfield: boolean;
  /** Zone volumes drawn. */
  showZones: boolean;
  /** The whole route since engine start, rather than the last few minutes. */
  fullTrack: boolean;
  selectedAircraftId: string | null;
  cameraMode: CameraMode;
  paused: boolean;
  /** Text drawn on the map, in the page language. */
  labels?: AircraftMapLabels;
  /** Seconds without a fix after which an aircraft is drawn as a ghost. */
  staleAfterS?: number;
  /** Called when the user clicks an aircraft on the map. */
  onSelectAircraft: (id: string) => void;
  /** Called with the map API once the viewer exists, and with null on teardown. */
  onReady: (api: AircraftMapApi | null) => void;
};

export default function AircraftMap({
  center,
  googleMapsApiKey,
  zones,
  airfield,
  showAirfield,
  showZones,
  fullTrack,
  selectedAircraftId,
  cameraMode,
  paused,
  labels = DEFAULT_LABELS,
  staleAfterS,
  onSelectAircraft,
  onReady,
}: AircraftMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ReturnType<typeof createAircraftScene> | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Latest props, for applying to a scene that finishes loading later.
  const settingsRef = useRef({
    center,
    googleMapsApiKey,
    zones,
    airfield,
    showAirfield,
    showZones,
    fullTrack,
    selectedAircraftId,
    cameraMode,
    paused,
    labels,
    staleAfterS,
    onSelectAircraft,
  });

  useEffect(() => {
    settingsRef.current = {
      center,
      googleMapsApiKey,
      zones,
      airfield,
      showAirfield,
      showZones,
      fullTrack,
      selectedAircraftId,
      cameraMode,
      paused,
      labels,
      staleAfterS,
      onSelectAircraft,
    };
    sceneRef.current?.setLabels(labels);
    sceneRef.current?.setStaleAfter(staleAfterS);
    sceneRef.current?.setZones(zones);
    sceneRef.current?.setAirfieldVisible(showAirfield);
    sceneRef.current?.setZonesVisible(showZones);
    sceneRef.current?.setFullTrack(fullTrack);
    sceneRef.current?.setSelectedAircraft(selectedAircraftId);
    sceneRef.current?.setCameraMode(cameraMode);
    sceneRef.current?.setPaused(paused);
  }, [
    center,
    googleMapsApiKey,
    zones,
    airfield,
    showAirfield,
    showZones,
    fullTrack,
    selectedAircraftId,
    cameraMode,
    paused,
    labels,
    staleAfterS,
    onSelectAircraft,
  ]);

  // Separate so toggling the layer doesn't rebuild it.
  useEffect(() => {
    sceneRef.current?.setAirfield(airfield);
  }, [airfield]);

  useEffect(() => {
    let cancelled = false;
    let ready = false;
    let created: ReturnType<typeof createAircraftScene> | null = null;

    loadCesium()
      .then(async (Cesium) => {
        if (cancelled || !containerRef.current) return;
        const aircraftScene = createAircraftScene(
          Cesium,
          containerRef.current,
          settingsRef.current.center,
          settingsRef.current.googleMapsApiKey,
          (id) => settingsRef.current.onSelectAircraft(id),
          () => {
            if (!cancelled) setLoaded(true);
          },
        );
        created = aircraftScene;
        aircraftScene.setLabels(settingsRef.current.labels);
        aircraftScene.setStaleAfter(settingsRef.current.staleAfterS);
        // Heights depend on the ground measured at the aerodrome, so nothing
        // with a height is drawn before that (a few seconds at most).
        await aircraftScene.measureGround(settingsRef.current.airfield);
        if (cancelled) return;
        aircraftScene.setZones(settingsRef.current.zones);
        aircraftScene.setAirfield(settingsRef.current.airfield);
        aircraftScene.setAirfieldVisible(settingsRef.current.showAirfield);
        aircraftScene.setZonesVisible(settingsRef.current.showZones);
        aircraftScene.setFullTrack(settingsRef.current.fullTrack);
        aircraftScene.setSelectedAircraft(
          settingsRef.current.selectedAircraftId,
        );
        aircraftScene.setCameraMode(settingsRef.current.cameraMode);
        aircraftScene.setPaused(settingsRef.current.paused);
        ready = true;
        sceneRef.current = aircraftScene;
        onReady({
          setClockOffset: aircraftScene.setClockOffset,
          updateAircraft: aircraftScene.updateAircraft,
          removeAircraft: aircraftScene.removeAircraft,
          setTrail: aircraftScene.setTrail,
          setFlightStart: aircraftScene.setFlightStart,
          setMarkers: aircraftScene.setMarkers,
          flyTo: aircraftScene.flyTo,
          resetCamera: () => aircraftScene.resetCamera(),
          nudgeCamera: aircraftScene.nudgeCamera,
        });
      })
      .catch((error) => console.error(error));

    return () => {
      cancelled = true;
      if (!created) return;
      if (ready) onReady(null);
      created.destroy();
      sceneRef.current = null;
    };
  }, [onReady]);

  return (
    <>
      <div ref={containerRef} className="absolute inset-0" />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-background text-sm text-foreground-2">
          {labels.loading}
        </div>
      )}
    </>
  );
}
