import type * as CesiumModule from "cesium";
import type { Cesium } from "@/lib/aircraft/cesium";
import type { GroundModel } from "@/lib/aircraft/ground";
import type { AirfieldLayout } from "@/types/aircraft";

/** Drawn width of the runway line, pixels. */
const RUNWAY_WIDTH_PX = 8;
/**
 * Lines on the aerodrome surface sit this far above it, so the 3D tiles do
 * not swallow them.
 */
export const SURFACE_LIFT_M = 0.3;

/**
 * The home aerodrome on the live map: runway, circuit and reference point,
 * on the ground. Rebuilt when the layout changes; hidden as a whole on request.
 */
export function createAirfieldLayer(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  groundModel: GroundModel,
) {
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

  return { set: setAirfield, setVisible: setAirfieldVisible };
}
