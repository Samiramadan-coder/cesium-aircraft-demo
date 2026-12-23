import type * as CesiumModule from "cesium";
import type { Cesium } from "@/lib/aircraft/cesium";

// Real sunlight and shadows by day; at night the scene is lit from the
// camera instead, so the aircraft stays visible.
const DAYLIGHT_MIN_SUN_ELEVATION_DEG = 4;
const LIGHTING_CHECK_INTERVAL_S = 60;
/** Shadows are drawn up to this far from the camera, meters. */
const SHADOW_DISTANCE_M = 2_000;

/**
 * Lights the scene for the clock's time: by day the real sun lights the
 * aircraft and it casts a shadow; at night the light comes from the camera so
 * the aircraft is never in the dark. Returns a function that removes it.
 */
export function attachSceneLighting(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  center: { lat: number; lng: number },
) {
  const { scene, clock, camera } = viewer;

  const light = new Cesium.DirectionalLight({ direction: camera.directionWC });
  scene.light = light;
  const sunLight = new Cesium.SunLight();
  scene.shadowMap.maximumDistance = SHADOW_DISTANCE_M;
  scene.shadowMap.softShadows = true;
  scene.shadowMap.darkness = 0.45;
  scene.shadowMap.size = 2048;

  const areaUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(
    Cesium.Cartesian3.fromDegrees(center.lng, center.lat),
  );
  /** How high the sun stands over the area at `time`, degrees. */
  function sunElevation(time: CesiumModule.JulianDate) {
    const toFixed =
      Cesium.Transforms.computeIcrfToFixedMatrix(time) ??
      Cesium.Transforms.computeTemeToPseudoFixedMatrix(time);
    const sun = Cesium.Matrix3.multiplyByVector(
      toFixed,
      Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(
        time,
      ),
      new Cesium.Cartesian3(),
    );
    Cesium.Cartesian3.normalize(sun, sun);
    return Cesium.Math.toDegrees(Math.asin(Cesium.Cartesian3.dot(sun, areaUp)));
  }

  let checkedAt: CesiumModule.JulianDate | undefined;
  const removeLightingListener = scene.preRender.addEventListener(() => {
    const time = clock.currentTime;
    if (
      checkedAt &&
      Math.abs(Cesium.JulianDate.secondsDifference(time, checkedAt)) <
        LIGHTING_CHECK_INTERVAL_S
    ) {
      return;
    }
    checkedAt = Cesium.JulianDate.clone(time);
    const daylight = sunElevation(time) > DAYLIGHT_MIN_SUN_ELEVATION_DEG;
    scene.light = daylight ? sunLight : light;
    viewer.shadows = daylight;
  });
  const removeLightListener = scene.preRender.addEventListener(() => {
    light.direction = Cesium.Cartesian3.clone(camera.directionWC, light.direction);
  });

  return () => {
    removeLightingListener();
    removeLightListener();
  };
}
