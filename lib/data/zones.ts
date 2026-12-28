import "server-only";

import { cache } from "react";
import { api } from "@/lib/api/client";
import type { ZONE_ACTIVE_VALUES } from "@/lib/search-params/zones";
import type {
  Aerodrome,
  TrackedZone,
  TrackingSettings,
  ZoneComputed,
  ZoneVersion,
} from "@/types/tracking";

const zonePath = (id: string) => `/v1/tracking/zones/${encodeURIComponent(id)}`;

/**
 * The zones, optionally filtered by name and active state. Cached per
 * request (primitive arguments), so a page and its metadata share one call.
 */
export const getZones = cache(
  (search?: string, active?: (typeof ZONE_ACTIVE_VALUES)[number] | null) =>
    api.get<TrackedZone[]>("/v1/tracking/zones", {
      query: { search: search || undefined, active: active ?? undefined },
    }),
);

export const getZoneVersions = (id: string) =>
  api.get<ZoneVersion[]>(`${zonePath(id)}/versions`);

export const getZoneComputed = (id: string) =>
  api.get<ZoneComputed>(`${zonePath(id)}/computed`);

export const getTrackingSettings = () =>
  api.get<TrackingSettings>("/v1/tracking/settings");

export const getAerodrome = () => api.get<Aerodrome>("/v1/aerodrome");
