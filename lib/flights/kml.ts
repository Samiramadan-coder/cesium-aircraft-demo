import { DISPLAY_TIME_ZONE } from "@/constants/time-zone";
import type { Flight, ReplayPoint } from "@/types/flights";

const FEET_TO_METERS = 0.3048;

const escapeXml = (text: string) =>
  text.replace(
    /[<>&'"]/g,
    (char) =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[
        char
      ]!,
  );

/** "lon,lat,alt": KML coordinates, altitude in meters above sea level. */
const coordinates = (point: ReplayPoint) =>
  `${point.lon.toFixed(7)},${point.lat.toFixed(7)},${(point.altitudeFt * FEET_TO_METERS).toFixed(1)}`;

/** The recorded point closest to `time`. */
function pointAt(points: ReplayPoint[], time: number) {
  let best = points[0];
  for (const point of points) {
    if (Math.abs(point.time - time) < Math.abs(best.time - time)) best = point;
  }
  return best;
}

export type FlightKmlInfo = {
  flight: Flight;
  points: ReplayPoint[];
  aircraftLabel: string;
  pilotName: string | null;
};

/**
 * One flight as KML for Google Earth: a gx:Track with a <when> per point, so
 * it can be replayed with the time slider, the plain route as a LineString
 * (for viewers without gx:Track), and takeoff / landing placemarks.
 * Altitudes are above mean sea level, which is KML's "absolute".
 */
export function flightToKml({
  flight,
  points,
  aircraftLabel,
  pilotName,
}: FlightKmlInfo) {
  const time = (ms: number | null) =>
    ms == null
      ? "—"
      : new Intl.DateTimeFormat("en-GB", {
          dateStyle: "medium",
          timeStyle: "medium",
          timeZone: DISPLAY_TIME_ZONE,
        }).format(ms);

  const name = `${flight.id.toUpperCase()} · ${aircraftLabel}`;
  const description = [
    `Aircraft: ${aircraftLabel} (${flight.aircraftType})`,
    `Pilot: ${pilotName ?? "—"}`,
    `Engine start: ${time(flight.engineStartTime)}`,
    `Takeoff: ${time(flight.takeoffTime)}`,
    `Landing: ${time(flight.landingTime)}`,
    `Engine shutdown: ${time(flight.engineShutdownTime)}`,
    `Times: ${DISPLAY_TIME_ZONE}`,
  ].join("\n");

  const placemark = (label: string, style: string, at: number | null) => {
    if (at == null || points.length === 0) return "";
    const point = pointAt(points, at);
    return `
    <Placemark>
      <name>${escapeXml(label)}</name>
      <styleUrl>#${style}</styleUrl>
      <TimeStamp><when>${new Date(at).toISOString()}</when></TimeStamp>
      <description>${escapeXml(time(at))}</description>
      <Point><altitudeMode>absolute</altitudeMode><coordinates>${coordinates(point)}</coordinates></Point>
    </Placemark>`;
  };

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>${escapeXml(name)}</name>
    <description>${escapeXml(description)}</description>
    <Schema id="telemetry">
      <gx:SimpleArrayField name="groundSpeedKt" type="int"><displayName>Ground speed (kt)</displayName></gx:SimpleArrayField>
      <gx:SimpleArrayField name="altitudeFt" type="int"><displayName>Altitude (ft AMSL)</displayName></gx:SimpleArrayField>
    </Schema>
    <Style id="track">
      <LineStyle><color>ff5aa5e3</color><width>3</width></LineStyle>
      <IconStyle><Icon><href>http://maps.google.com/mapfiles/kml/shapes/airports.png</href></Icon></IconStyle>
    </Style>
    <Style id="route">
      <LineStyle><color>99ffffff</color><width>2</width></LineStyle>
    </Style>
    <Style id="takeoff">
      <IconStyle><color>ff5ec522</color><Icon><href>http://maps.google.com/mapfiles/kml/paddle/grn-circle.png</href></Icon></IconStyle>
    </Style>
    <Style id="landing">
      <IconStyle><color>ff0b9ef5</color><Icon><href>http://maps.google.com/mapfiles/kml/paddle/orange-circle.png</href></Icon></IconStyle>
    </Style>
    <Placemark>
      <name>${escapeXml(`${name} (replay)`)}</name>
      <styleUrl>#track</styleUrl>
      <gx:Track>
        <altitudeMode>absolute</altitudeMode>
${points.map((point) => `        <when>${new Date(point.time).toISOString()}</when>`).join("\n")}
${points.map((point) => `        <gx:coord>${coordinates(point).replaceAll(",", " ")}</gx:coord>`).join("\n")}
        <ExtendedData>
          <SchemaData schemaUrl="#telemetry">
            <gx:SimpleArrayData name="groundSpeedKt">
${points.map((point) => `              <gx:value>${Math.round(point.groundSpeedKt)}</gx:value>`).join("\n")}
            </gx:SimpleArrayData>
            <gx:SimpleArrayData name="altitudeFt">
${points.map((point) => `              <gx:value>${Math.round(point.altitudeFt)}</gx:value>`).join("\n")}
            </gx:SimpleArrayData>
          </SchemaData>
        </ExtendedData>
      </gx:Track>
    </Placemark>
    <Placemark>
      <name>${escapeXml(`${name} (route)`)}</name>
      <styleUrl>#route</styleUrl>
      <LineString>
        <altitudeMode>absolute</altitudeMode>
        <coordinates>${points.map(coordinates).join(" ")}</coordinates>
      </LineString>
    </Placemark>${placemark("Takeoff", "takeoff", flight.takeoffTime)}${placemark("Landing", "landing", flight.landingTime)}
  </Document>
</kml>
`;
}
