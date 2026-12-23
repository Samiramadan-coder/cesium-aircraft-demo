"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api/client";
import { runAction, type ActionResult } from "@/lib/api/errors";
import type { CorrectFlightPayload } from "@/types/flights";

/**
 * `PATCH /v1/tracking/flights/{flight}`: the pilot, flight type and booking
 * reference, set by operations. The pilot also moves to the flight's alerts,
 * and a new type recalculates compliance, so every page showing flights is
 * refreshed.
 */
export async function correctFlight(
  flightId: string,
  payload: CorrectFlightPayload,
): Promise<ActionResult<unknown>> {
  const result = await runAction(() =>
    api.patch<unknown>(
      `/v1/tracking/flights/${encodeURIComponent(flightId)}`,
      payload,
    ),
  );
  if (result.ok) revalidatePath("/[locale]/(main)", "layout");
  return result;
}
