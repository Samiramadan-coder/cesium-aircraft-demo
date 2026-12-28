import { z } from "zod";
import { ALERT_CHANNELS } from "@/types/alerts";

export type TrackingSettingsErrorKey =
  | "numberRequired"
  | "wholeNumber"
  | "positive"
  | "recipientsRequired"
  | "outOfRange";

/**
 * Landing-detection limits (ET-34) and the range the API accepts for each.
 * They tell a touch-and-go, a stop-and-go and a full stop apart.
 */
export const LANDING_LIMITS = {
  touchAndGoMaxGroundSec: { min: 5, max: 300, unit: "seconds" },
  touchAndGoMinSpeedKt: { min: 0, max: 60, unit: "knots" },
  stopSpeedKt: { min: 1, max: 20, unit: "knots" },
  stopAndGoMaxSec: { min: 10, max: 900, unit: "seconds" },
  runwayHalfWidthM: { min: 5, max: 200, unit: "meters" },
} as const;
export type LandingLimit = keyof typeof LANDING_LIMITS;

/** Takes a translator for `Zones.settings.errors`. */
export function createTrackingSettingsSchema(
  t: (key: TrackingSettingsErrorKey, values?: Record<string, number>) => string,
) {
  const positiveInt = () =>
    z
      .number({ error: t("numberRequired") })
      .int(t("wholeNumber"))
      .positive(t("positive"));

  // Optional: older backends don't send the limits, and then the form
  // doesn't show them
  const limit = ({ min, max }: { min: number; max: number }) =>
    z
      .number({ error: t("numberRequired") })
      .min(min, t("outOfRange", { min, max }))
      .max(max, t("outOfRange", { min, max }))
      .optional();

  return z.object({
    signalLossTimeoutSec: positiveInt(),
    flightDetectionSpeedKt: positiveInt(),
    alertRecipients: z
      .array(z.enum(ALERT_CHANNELS))
      .min(1, t("recipientsRequired")),
    touchAndGoMaxGroundSec: limit(LANDING_LIMITS.touchAndGoMaxGroundSec),
    touchAndGoMinSpeedKt: limit(LANDING_LIMITS.touchAndGoMinSpeedKt),
    stopSpeedKt: limit(LANDING_LIMITS.stopSpeedKt),
    stopAndGoMaxSec: limit(LANDING_LIMITS.stopAndGoMaxSec),
    runwayHalfWidthM: limit(LANDING_LIMITS.runwayHalfWidthM),
  });
}

export type TrackingSettingsValues = z.infer<
  ReturnType<typeof createTrackingSettingsSchema>
>;
