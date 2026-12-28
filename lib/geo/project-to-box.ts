import type { LatLon } from "@/types/tracking";

/**
 * Projects lat/lon onto a `size`×`size` SVG box framing all the points,
 * keeping their aspect ratio and centring both axes. `minSpanDeg` stops a
 * tight cluster (or a single point) from being zoomed in to fill the box.
 */
export function projectToBox(
  points: LatLon[],
  {
    size,
    padding,
    minSpanDeg = 0,
  }: { size: number; padding: number; minSpanDeg?: number },
) {
  const meanLat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
  // A degree of longitude shrinks towards the poles.
  const lonScale = Math.cos((meanLat * Math.PI) / 180);

  const xs = points.map((p) => p.lon * lonScale);
  const ys = points.map((p) => p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;

  const inner = size - padding * 2;
  const scale = inner / (Math.max(spanX, spanY, minSpanDeg) || 1);
  const offsetX = padding + (inner - spanX * scale) / 2;
  const offsetY = padding + (inner - spanY * scale) / 2;

  return xs.map((x, i) => ({
    x: offsetX + (x - minX) * scale,
    // SVG's y axis points down, latitude points up.
    y: size - (offsetY + (ys[i] - minY) * scale),
  }));
}
