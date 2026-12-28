import type * as CesiumModule from "cesium";
import type { Cesium } from "@/lib/aircraft/cesium";
import type { GroundModel } from "@/lib/aircraft/ground";
import { cameraLocation, zoneHierarchy } from "@/lib/aircraft/scene-parts";
import {
  type ZoneCameraView,
  getAircraftZoneState,
  zoneCameraView,
  zoneLabelPoint,
} from "@/lib/aircraft/zones";
import type { AircraftUpdate, FlightZone } from "@/types/aircraft";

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

const feet = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/**
 * The live map's zones: 3D volumes coloured by the aircraft inside or
 * approaching them, faded while the camera is in or next to one.
 * `reports` gives each aircraft's latest update, for zones added later.
 */
export function createZoneLayer(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  groundModel: GroundModel,
  reports: () => Iterable<readonly [string, AircraftUpdate | undefined]>,
) {
  const { scene, camera } = viewer;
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
    const at = cameraLocation(Cesium, camera, cameraCartographic);
    if (!at) return;
    for (const record of zoneRecords.values()) {
      const view = zoneCameraView(
        at.point,
        at.heightM,
        record.zone,
        groundModel.zoneHeight(record.zone.minAltitude),
        groundModel.zoneHeight(record.zone.maxAltitude),
      );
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
        hierarchy: zoneHierarchy(Cesium, zone),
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
    for (const [id, report] of reports()) {
      if (report) evaluateZone(record, id, report);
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

  let zonesVisible = true;
  function setZonesVisible(visible: boolean) {
    zonesVisible = visible;
    for (const record of zoneRecords.values()) record.entity.show = visible;
  }

  /** Re-checks one aircraft against every zone after its update. */
  function report(aircraftId: string, update: AircraftUpdate) {
    for (const record of zoneRecords.values()) {
      if (evaluateZone(record, aircraftId, update)) styleZone(record);
    }
  }

  /** Forgets an aircraft that left the map. */
  function forget(aircraftId: string) {
    for (const record of zoneRecords.values()) {
      if (record.aircraftStates.delete(aircraftId)) styleZone(record);
    }
  }

  return {
    set: setZones,
    setVisible: setZonesVisible,
    report,
    forget,
    destroy: removeZoneFadeListener,
  };
}
