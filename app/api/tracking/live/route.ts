import { NextResponse } from "next/server";

import {
  toLivePositions,
  type LivePositions,
} from "@/lib/aircraft/live-tracking";
import { api } from "@/lib/api/client";
import { toErrorResponse } from "@/lib/api/route";
import type { LiveTrackingSnapshot } from "@/types/tracking";

export const dynamic = "force-dynamic";

/**
 * Latest position of every aircraft. The live map polls it as a fallback:
 * every 3 s while Reverb is down, every 60 s while it's up (KPIs, catch-up).
 */
export async function GET() {
  try {
    const snapshot = await api.get<LiveTrackingSnapshot>("/v1/tracking/live", {
      skipAuthRedirect: true,
      cache: "no-store",
    });
    return NextResponse.json<LivePositions>(toLivePositions(snapshot));
  } catch (error) {
    return toErrorResponse(error);
  }
}
