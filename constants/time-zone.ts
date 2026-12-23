/**
 * Time zone every time in the app is shown in: the club's local time. Kept
 * in step with the backend's TRACKING_DISPLAY_TIMEZONE; override with
 * NEXT_PUBLIC_DISPLAY_TIME_ZONE for a club elsewhere.
 */
export const DISPLAY_TIME_ZONE =
  process.env.NEXT_PUBLIC_DISPLAY_TIME_ZONE || "Asia/Dubai";
