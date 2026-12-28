// Types only: the Cesium runtime is the prebuilt bundle served from
// public/cesium (see loadCesium).
import type * as CesiumModule from "cesium";
import type { AirfieldLayout } from "@/types/aircraft";
import { type Cesium, FEET_TO_METERS } from "@/lib/aircraft/cesium";

/** Aircraft this close to the aerodrome never go below its surface. */
const AERODROME_RADIUS_M = 5_000;
/**
 * Lift over an estimated ground height (the aerodrome's, which is a few
 * meters off from point to point), so the wheels never sink into the runway.
 */
export const GROUND_CLEARANCE_M = 0.8;
/**
 * Lift over the ground measured right under the aircraft: the models have
 * their wheels on their origin (see glb-ground.ts), so only enough to keep
 * the tyres from flickering into the runway surface.
 */
export const MEASURED_GROUND_CLEARANCE_M = 0.05;
/** Give up measuring the ground (tiles still loading) after this long. */
const GROUND_SAMPLE_TIMEOUT_MS = 10_000;

/**
 * Heights for one viewer, shared by the live map and the replay.
 *
 * Tracker altitudes are above mean sea level; Cesium / Google 3D Tiles
 * heights are above the WGS84 ellipsoid. The difference (geoid height, about
 * -38 m at OMEF) is measured at the aerodrome: map ground height minus
 * published elevation. Until measured, heights are uncorrected.
 */
export function createGroundModel(Cesium: Cesium, viewer: CesiumModule.Viewer) {
  const { scene } = viewer;
  let seaLevelOffsetM = 0;
  let aerodrome: { center: CesiumModule.Cartesian3; groundM: number } | null =
    null;
  const surfaceScratch = new Cesium.Cartesian3();

  /** Whether a point is within the aerodrome's radius (once measured). */
  function nearAerodrome(lat: number, lng: number) {
    if (!aerodrome) return false;
    const surface = Cesium.Cartesian3.fromDegrees(
      lng,
      lat,
      0,
      undefined,
      surfaceScratch,
    );
    return (
      Cesium.Cartesian3.distance(surface, aerodrome.center) <= AERODROME_RADIUS_M
    );
  }

  /** Cesium height (meters) for a reported altitude (feet AMSL). */
  function toHeight(
    lat: number,
    lng: number,
    altitudeFt: number,
    onGround = false,
  ) {
    const height = altitudeFt * FEET_TO_METERS + seaLevelOffsetM;
    if (!aerodrome || !nearAerodrome(lat, lng)) return height;
    // GPS altitude is a few meters off: keep aircraft on, not under, the
    // runway, and put those on the ground exactly on it.
    const ground = aerodrome.groundM + GROUND_CLEARANCE_M;
    return onGround ? ground : Math.max(height, ground);
  }

  /** Cesium height (meters) of a zone floor or ceiling (feet AMSL). */
  function zoneHeight(altitudeFt: number) {
    return altitudeFt * FEET_TO_METERS + seaLevelOffsetM;
  }

  /**
   * Heights (meters above the ellipsoid) of the ground or whatever stands
   * on it in the 3D world, at its most detailed; undefined where not loaded
   * yet. Our own drawings (zones, aircraft, routes) are not measured.
   */
  async function sampleGroundMany(points: Array<{ lat: number; lng: number }>) {
    const cartographics = points.map((p) =>
      Cesium.Cartographic.fromDegrees(p.lng, p.lat),
    );
    try {
      if (!scene.globe.show) {
        // Google 3D Tiles: terrain is part of the tileset.
        const sampled = await scene.sampleHeightMostDetailed(
          cartographics,
          viewer.entities.values,
        );
        return sampled.map((c) =>
          c && Number.isFinite(c.height) ? c.height : undefined,
        );
      }
      if (viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider) {
        return points.map(() => undefined); // World Terrain still loading
      }
      const sampled = await Cesium.sampleTerrainMostDetailed(
        viewer.terrainProvider,
        cartographics,
      );
      return sampled.map((c) =>
        Number.isFinite(c.height) ? c.height : undefined,
      );
    } catch {
      return points.map(() => undefined);
    }
  }

  async function sampleGround(lat: number, lng: number) {
    const [height] = await sampleGroundMany([{ lat, lng }]);
    return height;
  }

  /**
   * Measures the ground at the aerodrome; resolves when done or given up.
   * The last measurement is kept in the browser: while the 3D tiles load
   * slowly the first try can fail, which left altitudes uncorrected (tens of
   * meters off). With a stored one the map starts at once and the stored
   * value is refreshed in the background.
   */
  async function measureGround(layout: AirfieldLayout | null) {
    if (!layout) return;
    const { lat, lng } = layout.referencePoint;
    const key = `aerodrome-ground:${lat.toFixed(5)},${lng.toFixed(5)},${layout.elevationFt}`;
    const applyGround = (ground: number) => {
      seaLevelOffsetM = ground - layout.elevationFt * FEET_TO_METERS;
      aerodrome = {
        center: Cesium.Cartesian3.fromDegrees(lng, lat, 0),
        groundM: ground,
      };
    };
    const stored = readStoredGround(key, layout.elevationFt);
    if (stored !== undefined) {
      applyGround(stored);
      void measureAerodrome(layout).then((ground) => {
        if (ground !== undefined) storeGround(key, ground);
      });
      return;
    }
    const ground = await measureAerodrome(layout);
    if (ground === undefined) {
      console.warn(
        "Could not measure the aerodrome ground; altitudes are not corrected.",
      );
      return;
    }
    applyGround(ground);
    storeGround(key, ground);
  }

  /** The aerodrome's ground height (ellipsoid, m), or undefined after the timeout. */
  async function measureAerodrome(layout: AirfieldLayout) {
    // The 3D world is a meter or several off from point to point (238 m at
    // the reference point, 242 m at the runway ends), so the middle value
    // of several points is used.
    const points = [
      layout.referencePoint,
      ...layout.runwayThresholds.map((t) => t.threshold),
    ];
    const deadline = Date.now() + GROUND_SAMPLE_TIMEOUT_MS;
    while (Date.now() < deadline && !viewer.isDestroyed()) {
      const heights = (await sampleGroundMany(points))
        .filter((h): h is number => h !== undefined)
        .sort((a, b) => a - b);
      const ground = heights[Math.floor(heights.length / 2)];
      const offset = (ground ?? NaN) - layout.elevationFt * FEET_TO_METERS;
      // The geoid is within ±110 m of the ellipsoid; anything else is a miss.
      if (Number.isFinite(offset) && Math.abs(offset) < 110) return ground;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return undefined;
  }

  return {
    toHeight,
    zoneHeight,
    sampleGround,
    sampleGroundMany,
    measureGround,
    /** Measured aerodrome ground height (ellipsoid), if known. */
    get aerodromeGroundM() {
      return aerodrome?.groundM;
    },
  };
}

export type GroundModel = ReturnType<typeof createGroundModel>;

/** A stored aerodrome ground height, if plausible (geoid within ±110 m). */
function readStoredGround(key: string, elevationFt: number) {
  try {
    const value = Number(window.localStorage.getItem(key));
    const offset = value - elevationFt * FEET_TO_METERS;
    return window.localStorage.getItem(key) !== null &&
      Number.isFinite(value) &&
      Math.abs(offset) < 110
      ? value
      : undefined;
  } catch {
    return undefined; // storage blocked
  }
}

function storeGround(key: string, ground: number) {
  try {
    window.localStorage.setItem(key, String(ground));
  } catch {
    // storage blocked or full: measured again next time
  }
}

/**
 * Velocity (Earth-fixed, m/s) at `point` for a heading (degrees from north),
 * horizontal speed and climb rate: what the Hermite curve through the fixes
 * is tangent to.
 */
export function velocityVector(
  Cesium: Cesium,
  point: CesiumModule.Cartesian3,
  headingDeg: number,
  horizontalMps: number,
  climbMps: number,
) {
  const heading = Cesium.Math.toRadians(headingDeg);
  return Cesium.Matrix4.multiplyByPointAsVector(
    Cesium.Transforms.eastNorthUpToFixedFrame(point),
    new Cesium.Cartesian3(
      Math.sin(heading) * horizontalMps,
      Math.cos(heading) * horizontalMps,
      climbMps,
    ),
    new Cesium.Cartesian3(),
  );
}

/**
 * A velocity safe to give a Hermite SampledPositionProperty. Cesium returns
 * (0, 0, 0), the centre of the Earth, between identical positions whose
 * velocities are all exactly zero (an aircraft standing still, e.g. after a
 * gap in the data), which put the camera inside the Earth and, with the
 * model clamped to the ground, stopped rendering ("Cannot set properties
 * of undefined (setting 'height')"). A negligible climb (1 µm/s) avoids it.
 */
export function hermiteVelocity(
  Cesium: Cesium,
  velocity: CesiumModule.Cartesian3,
): CesiumModule.Cartesian3 {
  if (velocity.x !== 0 || velocity.y !== 0 || velocity.z !== 0) return velocity;
  return new Cesium.Cartesian3(0, 0, 1e-6);
}

/**
 * Local frame with X = north, Y = west, Z = up, so heading 0 points the
 * model's nose north and positive heading turns clockwise (compass).
 */
export function northWestUpFrame(Cesium: Cesium) {
  return Cesium.Transforms.localFrameToFixedFrameGenerator("north", "west");
}
