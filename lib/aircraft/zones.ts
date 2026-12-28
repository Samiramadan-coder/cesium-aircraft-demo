import type {
  AircraftPosition,
  AircraftZoneState,
  AircraftZoneStatus,
  FlightZone,
} from "@/types/aircraft";

/** How close to a zone's edge (horizontally) counts as "approaching". */
export const ZONE_WARNING_DISTANCE_M = 500;

const METERS_PER_DEG_LAT = 111_320;

type ZonePoint = Pick<AircraftPosition, "lat" | "lng" | "altitude">;

/**
 * Horizontal relation of a point to one ring of a polygon. Works on a flat
 * local projection in meters centred on the point, which is accurate to well
 * under a meter per kilometer at zone scale (tens of kilometers).
 */
function locateInRing(point: ZonePoint, ring: FlightZone["coordinates"]) {
  const metersPerDegLng =
    METERS_PER_DEG_LAT * Math.cos((point.lat * Math.PI) / 180);
  const vertices = ring.map(({ lat, lng }) => ({
    x: (lng - point.lng) * metersPerDegLng,
    y: (lat - point.lat) * METERS_PER_DEG_LAT,
  }));

  let inside = false;
  let distanceToEdge = Infinity;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i];
    const b = vertices[j];

    // Ray casting: count the edges crossed by a ray from the point (the
    // origin) toward +x. An odd count means the point is inside.
    if (
      a.y > 0 !== b.y > 0 &&
      a.x + ((0 - a.y) / (b.y - a.y)) * (b.x - a.x) > 0
    ) {
      inside = !inside;
    }

    // Distance from the origin to the edge segment a-b.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t =
      lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
    distanceToEdge = Math.min(
      distanceToEdge,
      Math.hypot(a.x + t * dx, a.y + t * dy),
    );
  }

  return { inside, distanceToEdge };
}

/** Like `locateInRing`, but a point inside a hole is outside the zone. */
function locateInPolygon(point: ZonePoint, zone: FlightZone) {
  let { inside, distanceToEdge } = locateInRing(point, zone.coordinates);
  for (const hole of zone.holes ?? []) {
    const inHole = locateInRing(point, hole);
    if (inHole.inside) inside = false;
    distanceToEdge = Math.min(distanceToEdge, inHole.distanceToEdge);
  }
  return { inside, distanceToEdge };
}

/**
 * State of one aircraft position relative to one 3D zone. Altitudes are
 * compared in feet on both sides, the unit the app uses everywhere.
 *
 * "inside" needs both: within the polygon and within the altitude band.
 * "approaching" means outside the polygon, within `warningDistanceMeters` of
 * its edge, and at an altitude that would put the aircraft inside the volume.
 * The distance defaults to the zone's own, then to ZONE_WARNING_DISTANCE_M.
 */
export function getAircraftZoneState(
  point: ZonePoint,
  zone: FlightZone,
  warningDistanceMeters = zone.warningDistanceMeters ?? ZONE_WARNING_DISTANCE_M,
): AircraftZoneState {
  const { inside, distanceToEdge } = locateInPolygon(point, zone);
  const below = point.altitude < zone.minAltitude;
  const above = point.altitude > zone.maxAltitude;

  if (inside) return below ? "below" : above ? "above" : "inside";
  if (!below && !above && distanceToEdge <= warningDistanceMeters) {
    return "approaching";
  }
  return "outside";
}

const STATE_PRIORITY: Record<AircraftZoneState, number> = {
  inside: 4,
  approaching: 3,
  below: 2,
  above: 1,
  outside: 0,
};

/**
 * The zone that matters most for an aircraft right now (inside beats
 * approaching beats under/over), or null if it is clear of every zone.
 */
export function getPrimaryZoneStatus(
  point: ZonePoint,
  zones: FlightZone[],
  warningDistanceMeters?: number,
): AircraftZoneStatus | null {
  let primary: AircraftZoneStatus | null = null;
  for (const zone of zones) {
    const state = getAircraftZoneState(point, zone, warningDistanceMeters);
    if (
      state !== "outside" &&
      (!primary || STATE_PRIORITY[state] > STATE_PRIORITY[primary.state])
    ) {
      primary = { zone, state };
    }
  }
  return primary;
}

/**
 * Whether a point is within a zone's outline (holes excluded), and how far it
 * is from the nearest edge, meters. Altitude is not considered.
 */
export function zoneOutlineContains(
  point: { lat: number; lng: number },
  zone: FlightZone,
) {
  return locateInPolygon({ ...point, altitude: 0 }, zone);
}

/**
 * Where a zone's label goes: its northernmost corner rather than its middle.
 * Zones like the ATZ are centred on the aerodrome, so a label in the middle
 * sat on top of the aerodrome, runway and aircraft labels.
 */
export function zoneLabelPoint(coordinates: FlightZone["coordinates"]) {
  return coordinates.reduce(
    (north, point) => (point.lat > north.lat ? point : north),
    coordinates[0] ?? { lat: 0, lng: 0 },
  );
}

/** How close (horizontally or vertically) the camera counts as next to a zone, meters. */
export const ZONE_NEAR_M = 300;

export type ZoneCameraView = "inside" | "near" | "away";

/**
 * Where the camera is relative to a zone's volume, so a zone seen from
 * inside or right next to it can fade instead of tinting the whole view.
 * `floorM`/`ceilingM` are the zone's Cesium heights.
 */
export function zoneCameraView(
  point: { lat: number; lng: number },
  heightM: number,
  zone: FlightZone,
  floorM: number,
  ceilingM: number,
): ZoneCameraView {
  if (heightM < floorM - ZONE_NEAR_M || heightM > ceilingM + ZONE_NEAR_M) {
    return "away";
  }
  const { inside, distanceToEdge } = zoneOutlineContains(point, zone);
  return inside && heightM >= floorM && heightM <= ceilingM
    ? "inside"
    : inside || distanceToEdge <= ZONE_NEAR_M
      ? "near"
      : "away";
}
