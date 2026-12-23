/** Used for aircraft without a model, and when theirs fails to load. */
export const DEFAULT_AIRCRAFT_MODEL_URL = "/models/aircraft.glb";

export type ModelSettings = {
  /** Size multiplier; an aircraft's own `modelScale` takes precedence. */
  scale: number;
  /** Keeps the aircraft visible from far away; true scale up close. */
  minimumPixelSize: number;
  maximumScale: number;
  // Degrees added to the reported attitude. Model files are normalized to
  // nose along glTF +Z (which Cesium flies forward) by
  // scripts/normalize-model.mjs, so these stay 0; prefer normalizing a new
  // model over setting them.
  headingOffset: number;
  pitchOffset: number;
  rollOffset: number;
};

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  scale: 1,
  minimumPixelSize: 72,
  maximumScale: 4000,
  headingOffset: 0,
  pitchOffset: 0,
  rollOffset: 0,
};

// Per-model overrides of the defaults above, keyed by model URL. Normally
// empty: fix a model's size or orientation in the file with
// `npm run normalize-model` instead. Sources and licenses of the model files
// are listed in public/models/CREDITS.md.
const MODEL_SETTINGS: Record<string, Partial<ModelSettings>> = {};

/** Settings for the model at `modelUrl` (the original URL, not a blob). */
export function modelSettingsFor(modelUrl: string): ModelSettings {
  return { ...DEFAULT_MODEL_SETTINGS, ...MODEL_SETTINGS[modelUrl] };
}

/** Node every bundled model has; its local X axis is the propeller shaft. */
export const PROPELLER_NODE = "propeller";
