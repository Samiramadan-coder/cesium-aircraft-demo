import type * as CesiumModule from "cesium";
import type { Cesium } from "@/lib/aircraft/cesium";
import type { ModelSettings } from "@/lib/aircraft/model-settings";

// Navigation lights (red left wingtip, green right, a white strobe on the
// tail) and a see-through propeller disc, placed from the model file itself:
// the bundled models carry the light lenses as "body_navred" /
// "body_navgreen" and the propeller as the "propeller" node. A model without
// them gets no lights.

/** Points in the model's frame as Cesium draws it: X forward, Y left, Z up, meters. */
type Point = [number, number, number];

export type ModelPoints = {
  navLeft: Point;
  navRight: Point;
  strobe: Point;
  propeller: Point;
  propellerRadius: number;
  /** Bounding-sphere radius, meters, as Cesium sizes the model. */
  radius: number;
};

type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: Point;
  rotation?: [number, number, number, number];
  scale?: Point;
};

type Gltf = {
  nodes: GltfNode[];
  meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
  accessors: Array<{ min?: number[]; max?: number[] }>;
  scenes?: Array<{ nodes: number[] }>;
  scene?: number;
};

const cache = new Map<string, Promise<ModelPoints | null>>();

/** Reads the light and propeller positions from a .glb; null without them. */
export function loadModelPoints(Cesium: Cesium, url: string) {
  let points = cache.get(url);
  if (!points) {
    points = fetch(url)
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .then((buffer) => (buffer ? readModelPoints(Cesium, buffer) : null))
      .catch(() => null);
    cache.set(url, points);
  }
  return points;
}

function readModelPoints(Cesium: Cesium, buffer: ArrayBuffer): ModelPoints | null {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) return null; // "glTF"
  const jsonLength = view.getUint32(12, true);
  const gltf = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)),
  ) as Gltf;

  // World matrix of every node (glTF frame: Y up).
  const world = new Map<number, CesiumModule.Matrix4>();
  const local = (node: GltfNode) =>
    node.matrix
      ? Cesium.Matrix4.fromColumnMajorArray(node.matrix)
      : Cesium.Matrix4.fromTranslationQuaternionRotationScale(
          Cesium.Cartesian3.fromArray(node.translation ?? [0, 0, 0]),
          new Cesium.Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
          Cesium.Cartesian3.fromArray(node.scale ?? [1, 1, 1]),
        );
  const visit = (index: number, parent: CesiumModule.Matrix4) => {
    const matrix = Cesium.Matrix4.multiply(parent, local(gltf.nodes[index]), new Cesium.Matrix4());
    world.set(index, matrix);
    for (const child of gltf.nodes[index].children ?? []) visit(child, matrix);
  };
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? [];
  for (const root of roots) visit(root, Cesium.Matrix4.IDENTITY);

  // Centre of a node's mesh, and the box of all meshes, in the glTF frame.
  const boxOf = (index: number) => {
    const node = gltf.nodes[index];
    if (node.mesh === undefined) return undefined;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      const accessor = gltf.accessors[primitive.attributes.POSITION];
      if (!accessor.min || !accessor.max) continue;
      // All 8 corners, transformed, so rotated nodes are boxed correctly.
      for (let corner = 0; corner < 8; corner++) {
        const p = Cesium.Matrix4.multiplyByPoint(
          world.get(index)!,
          new Cesium.Cartesian3(
            corner & 1 ? accessor.max[0] : accessor.min[0],
            corner & 2 ? accessor.max[1] : accessor.min[1],
            corner & 4 ? accessor.max[2] : accessor.min[2],
          ),
          new Cesium.Cartesian3(),
        );
        [p.x, p.y, p.z].forEach((v, i) => {
          min[i] = Math.min(min[i], v);
          max[i] = Math.max(max[i], v);
        });
      }
    }
    return { min, max };
  };
  const byName = (name: string) => gltf.nodes.findIndex((n) => n.name === name);
  const centre = (box: { min: number[]; max: number[] }) =>
    box.min.map((v, i) => (v + box.max[i]) / 2) as Point;

  const red = byName("body_navred");
  const green = byName("body_navgreen");
  const propeller = byName("propeller");
  if (red < 0 || green < 0 || propeller < 0) return null;
  const redBox = boxOf(red);
  const greenBox = boxOf(green);
  if (!redBox || !greenBox) return null;

  const all = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const propellerBox = { ...all, min: [...all.min], max: [...all.max] };
  gltf.nodes.forEach((_, index) => {
    const box = boxOf(index);
    if (!box) return;
    const inPropeller = isDescendant(gltf, propeller, index);
    for (const target of inPropeller ? [all, propellerBox] : [all]) {
      box.min.forEach((v, i) => (target.min[i] = Math.min(target.min[i], v)));
      box.max.forEach((v, i) => (target.max[i] = Math.max(target.max[i], v)));
    }
  });
  if (!Number.isFinite(all.min[0])) return null;

  // glTF (X, Y up, Z nose) to the model frame Cesium draws (X nose, Y left, Z up).
  const toModel = ([x, y, z]: Point): Point => [z, x, y];
  const hub = Cesium.Matrix4.getTranslation(world.get(propeller)!, new Cesium.Cartesian3());
  const propellerRadius = Number.isFinite(propellerBox.min[0])
    ? Math.max(
        propellerBox.max[0] - propellerBox.min[0],
        propellerBox.max[1] - propellerBox.min[1],
      ) / 2
    : 0;
  const half = all.max.map((v, i) => (v - all.min[i]) / 2);

  return {
    navLeft: toModel(centre(redBox)),
    navRight: toModel(centre(greenBox)),
    // Top of the tail: the rearmost, highest point.
    strobe: toModel([(all.min[0] + all.max[0]) / 2, all.max[1], all.min[2]]),
    propeller: toModel([hub.x, hub.y, hub.z]),
    propellerRadius,
    radius: Math.hypot(half[0], half[1], half[2]),
  };
}

function isDescendant(gltf: Gltf, ancestor: number, index: number): boolean {
  if (index === ancestor) return true;
  return (gltf.nodes[ancestor].children ?? []).some((child) =>
    isDescendant(gltf, child, index),
  );
}

/** Lights are drawn up to this camera distance, meters. */
const LIGHTS_MAX_DISTANCE_M = 3_000;
/** Strobe: two short flashes every STROBE_PERIOD_MS. */
const STROBE_PERIOD_MS = 1_200;
const STROBE_FLASH_MS = 70;

/**
 * Adds the lights and the propeller disc to an aircraft entity whose model
 * uses `settings`. `points` is read from its model file (null: nothing is
 * drawn). The lights and disc show while `engineOn` returns true. Returns a
 * function that removes them.
 */
export function addModelLights(
  Cesium: Cesium,
  viewer: CesiumModule.Viewer,
  aircraft: CesiumModule.Entity,
  getPoints: () => ModelPoints | null,
  getSettings: () => ModelSettings & { scale: number },
  engineOn: (time: CesiumModule.JulianDate) => boolean,
) {
  const { scene, camera } = viewer;
  const modelMatrix = new Cesium.Matrix4();
  const scratchCenter = new Cesium.Cartesian3();
  const sphere = new Cesium.BoundingSphere();

  /** Size Cesium draws the model at, relative to the file (minimumPixelSize). */
  const drawnScale = (points: ModelPoints, center: CesiumModule.Cartesian3) => {
    const settings = getSettings();
    sphere.center = center;
    sphere.radius = points.radius * settings.scale;
    const metersPerPixel = camera.getPixelSize(
      sphere,
      scene.drawingBufferWidth,
      scene.drawingBufferHeight,
    );
    const minimumPx = settings.minimumPixelSize * (window.devicePixelRatio || 1);
    const diameterPx = (2 * sphere.radius) / metersPerPixel;
    let scale = settings.scale;
    if (diameterPx < minimumPx) scale = (minimumPx * metersPerPixel) / (2 * points.radius);
    return Math.min(scale, settings.maximumScale * settings.scale);
  };

  const at = (pick: (points: ModelPoints) => Point) =>
    new Cesium.CallbackPositionProperty((time, result) => {
      const points = getPoints();
      if (!points || !aircraft.computeModelMatrix(time!, modelMatrix)) return undefined;
      const center = Cesium.Matrix4.getTranslation(modelMatrix, scratchCenter);
      const scale = drawnScale(points, center);
      const [x, y, z] = pick(points);
      return Cesium.Matrix4.multiplyByPoint(
        modelMatrix,
        new Cesium.Cartesian3(x * scale, y * scale, z * scale),
        result ?? new Cesium.Cartesian3(),
      );
    }, false);

  const near = new Cesium.DistanceDisplayCondition(0, LIGHTS_MAX_DISTANCE_M);
  const light = (
    pick: (points: ModelPoints) => Point,
    color: CesiumModule.Color,
    show: (time: CesiumModule.JulianDate) => boolean,
  ) =>
    viewer.entities.add({
      position: at(pick),
      point: {
        pixelSize: 6,
        color,
        outlineColor: color.withAlpha(0.35),
        outlineWidth: 4,
        distanceDisplayCondition: near,
        show: new Cesium.CallbackProperty((time) => !!getPoints() && show(time!), false),
      },
    });

  const strobeOn = (time: CesiumModule.JulianDate) => {
    const ms = Cesium.JulianDate.toDate(time).getTime() % STROBE_PERIOD_MS;
    return ms < STROBE_FLASH_MS || (ms > 3 * STROBE_FLASH_MS && ms < 4 * STROBE_FLASH_MS);
  };
  const entities = [
    light((p) => p.navLeft, Cesium.Color.fromCssColorString("#ff3b30"), engineOn),
    light((p) => p.navRight, Cesium.Color.fromCssColorString("#34d399"), engineOn),
    light((p) => p.strobe, Cesium.Color.WHITE, (time) => engineOn(time) && strobeOn(time)),
  ];

  // Propeller disc: a thin see-through ellipsoid across the shaft, turned
  // with the aircraft.
  const discRadii = new Cesium.Cartesian3();
  entities.push(
    viewer.entities.add({
      position: at((p) => p.propeller),
      orientation: new Cesium.CallbackProperty(
        (time, result) => aircraft.orientation?.getValue(time!, result),
        false,
      ),
      ellipsoid: {
        radii: new Cesium.CallbackProperty((time) => {
          const points = getPoints();
          if (!points || !aircraft.computeModelMatrix(time!, modelMatrix)) {
            return Cesium.Cartesian3.ZERO;
          }
          const scale = drawnScale(points, Cesium.Matrix4.getTranslation(modelMatrix, scratchCenter));
          const r = points.propellerRadius * scale;
          return Cesium.Cartesian3.fromElements(0.02 * scale, r, r, discRadii);
        }, false),
        material: Cesium.Color.WHITE.withAlpha(0.3),
        distanceDisplayCondition: near,
        show: new Cesium.CallbackProperty((time) => !!getPoints() && engineOn(time!), false),
      },
    }),
  );

  return () => {
    for (const entity of entities) viewer.entities.remove(entity);
  };
}
