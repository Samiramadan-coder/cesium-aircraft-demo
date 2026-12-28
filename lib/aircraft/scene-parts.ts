import type * as CesiumModule from "cesium";
import { type Cesium, FEET_TO_METERS } from "@/lib/aircraft/cesium";
import type { GroundModel } from "@/lib/aircraft/ground";
import type { FlightZone } from "@/types/aircraft";

// Pieces of the 3D scene drawn the same way by the live map and the replay.

/** Tiles loaded this many frames in a row count as loaded. */
const LOADED_FRAMES = 10;
/** Shown anyway after this long, ms. */
const LOAD_TIMEOUT_MS = 12_000;

/**
 * Calls `onLoaded` once the 3D world in view has loaded (the tiles stay
 * loaded for a few frames in a row), or after a timeout. Returns the
 * listener's remover.
 */
export function whenSceneLoaded(
  Cesium: Cesium,
  scene: CesiumModule.Scene,
  onLoaded: () => void,
) {
  let loadedFrames = 0;
  let loadedReported = false;
  const loadStartedAt = performance.now();
  return scene.postRender.addEventListener(() => {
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
}

/** A zone's outline, holes included, for an extruded polygon. */
export function zoneHierarchy(Cesium: Cesium, zone: FlightZone) {
  return new Cesium.PolygonHierarchy(
    Cesium.Cartesian3.fromDegreesArray(zone.coordinates.flatMap((c) => [c.lng, c.lat])),
    zone.holes?.map(
      (hole) =>
        new Cesium.PolygonHierarchy(
          Cesium.Cartesian3.fromDegreesArray(hole.flatMap((c) => [c.lng, c.lat])),
        ),
    ),
  );
}

/** The camera's position as lat/lng (degrees) and height (m), if on the globe. */
export function cameraLocation(
  Cesium: Cesium,
  camera: CesiumModule.Camera,
  scratch: CesiumModule.Cartographic,
) {
  const at = Cesium.Cartographic.fromCartesian(camera.positionWC, undefined, scratch);
  if (!at) return undefined;
  return {
    point: {
      lat: Cesium.Math.toDegrees(at.latitude),
      lng: Cesium.Math.toDegrees(at.longitude),
    },
    heightM: at.height,
  };
}

/**
 * Propeller turn rate while the engine runs, radians per second. Slower than
 * real (which would strobe at 60 fps), but reads as spinning.
 */
const PROPELLER_RAD_PER_S = 14;

/**
 * The propeller node's rotation at `time`: turning while the engine runs
 * (it stops with the clock), still otherwise.
 */
export function propellerRotation(
  Cesium: Cesium,
  time: CesiumModule.JulianDate,
  running: boolean,
  scratch: CesiumModule.Quaternion,
) {
  if (!running) return Cesium.Quaternion.IDENTITY;
  const angle = (time.secondsOfDay * PROPELLER_RAD_PER_S) % Cesium.Math.TWO_PI;
  return Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_X, angle, scratch);
}

/** Below this height above ground the drop line is hidden, feet. */
const DROP_LINE_MIN_AGL_FT = 15;

/**
 * A thin dashed line from the aircraft down to the ground while it flies,
 * so its height reads at a glance from any angle. Ends on the measured
 * aerodrome surface, or `aglFt` below the aircraft until that is measured.
 */
export function addDropLine(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  ground: GroundModel,
  {
    top,
    aglFt,
    airborne,
  }: {
    /** The aircraft's position at `time`, into `result`. */
    top: (
      time: CesiumModule.JulianDate,
      result: CesiumModule.Cartesian3,
    ) => CesiumModule.Cartesian3 | undefined;
    aglFt: (time: CesiumModule.JulianDate) => number;
    airborne: (time: CesiumModule.JulianDate) => boolean;
  },
) {
  const dropTop = new Cesium.Cartesian3();
  const dropCartographic = new Cesium.Cartographic();
  return viewer.entities.add({
    polyline: {
      positions: new Cesium.CallbackProperty((time) => {
        const point = top(time!, dropTop);
        if (!point) return [];
        const at = Cesium.Cartographic.fromCartesian(point, undefined, dropCartographic);
        if (!at) return [];
        const groundM = ground.aerodromeGroundM ?? at.height - aglFt(time!) * FEET_TO_METERS;
        return [
          Cesium.Cartesian3.clone(point),
          Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM),
        ];
      }, false),
      show: new Cesium.CallbackProperty(
        (time) => airborne(time!) && aglFt(time!) > DROP_LINE_MIN_AGL_FT,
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
}

/** How far below the aerodrome ground the follow camera may look, m. */
const CHASE_MAX_BELOW_GROUND_M = 20;

/**
 * Lifts the follow camera's `target` onto the aerodrome ground when it is
 * well under it (a bad position would take the camera inside the Earth).
 * Returns false when the target isn't on the globe.
 */
export function keepTargetAboveGround(
  Cesium: Cesium,
  target: CesiumModule.Cartesian3,
  groundM: number | undefined,
  scratch: CesiumModule.Cartographic,
) {
  const at = Cesium.Cartographic.fromCartesian(target, undefined, scratch);
  if (!at) return false;
  if (groundM !== undefined && at.height < groundM - CHASE_MAX_BELOW_GROUND_M) {
    Cesium.Cartesian3.fromRadians(at.longitude, at.latitude, groundM, undefined, target);
  }
  return true;
}
