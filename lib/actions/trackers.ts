"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/lib/api/client";
import { runAction, type ActionResult } from "@/lib/api/errors";
import type {
  FirmwareCheck,
  FirmwareVersionPayload,
  HealthPoint,
  TrackerCommand,
  TrackerDetails,
  TrackerLinkPayload,
  TrackerPayload,
} from "@/types/trackers";

/** `/v1/tracking/trackers/{id}` plus an optional sub-path. */
function trackerPath(trackerId: string, suffix = "") {
  return `/v1/tracking/trackers/${encodeURIComponent(trackerId)}${suffix}`;
}

/**
 * Runs a change and, when it succeeds, refreshes the trackers page — the
 * table, the KPIs and the firmware lists all come from the server.
 */
async function mutate<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  const result = await runAction(fn);
  if (result.ok) revalidatePath("/[locale]/(main)/trackers", "page");
  return result;
}

// Reads (used by the sheet and the edit form)

export async function getTracker(
  trackerId: string,
): Promise<ActionResult<TrackerDetails>> {
  return runAction(() => api.get<TrackerDetails>(trackerPath(trackerId)));
}

export async function getTrackerHealth(
  trackerId: string,
): Promise<ActionResult<HealthPoint[]>> {
  return runAction(() =>
    api.get<HealthPoint[]>(trackerPath(trackerId, "/health")),
  );
}

// Tracker CRUD

export async function addTracker(
  payload: TrackerPayload,
): Promise<ActionResult<unknown>> {
  return mutate(() => api.post<unknown>("/v1/tracking/trackers", payload));
}

export async function updateTracker(
  trackerId: string,
  payload: Partial<TrackerPayload>,
): Promise<ActionResult<unknown>> {
  return mutate(() => api.patch<unknown>(trackerPath(trackerId), payload));
}

export async function deleteTracker(
  trackerId: string,
): Promise<ActionResult<unknown>> {
  return mutate(() => api.delete<unknown>(trackerPath(trackerId)));
}

// Row actions

export async function linkTracker(
  trackerId: string,
  payload: TrackerLinkPayload,
): Promise<ActionResult<unknown>> {
  return mutate(() =>
    api.post<unknown>(trackerPath(trackerId, "/link"), payload),
  );
}

export async function unlinkTracker(
  trackerId: string,
): Promise<ActionResult<unknown>> {
  return mutate(() => api.post<unknown>(trackerPath(trackerId, "/unlink"), {}));
}

// Device commands answer asynchronously: the POST returns the command
// pending, and its status is polled until the device replies. One request
// at a time, a few seconds apart, so a waiting dialog stays light.
const COMMAND_POLL_MS = 2_500;
const COMMAND_TIMEOUT_MS = 30_000;

/** Sends a command and waits for the device (still pending after the timeout). */
async function runCommand(
  trackerId: string,
  suffix: string,
): Promise<TrackerCommand> {
  let command = await api.post<TrackerCommand>(trackerPath(trackerId, suffix), {});
  const deadline = Date.now() + COMMAND_TIMEOUT_MS;
  while (command.status === "pending" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS));
    command = await api.get<TrackerCommand>(
      trackerPath(
        trackerId,
        `/commands/${encodeURIComponent(command.id)}`,
      ),
    );
  }
  return command;
}

/** Doesn't change any stored data, so the page isn't refreshed. */
export async function sendTestPing(
  trackerId: string,
): Promise<ActionResult<TrackerCommand>> {
  return runAction(() => runCommand(trackerId, "/test-ping"));
}

/**
 * Asks the device for its version; once it replies the backend stores it,
 * so the tracker is read again for the installed and latest versions.
 */
export async function checkFirmware(
  trackerId: string,
): Promise<ActionResult<FirmwareCheck>> {
  return mutate(async () => {
    const command = await runCommand(trackerId, "/firmware/check");
    const tracker = await api.get<TrackerDetails>(trackerPath(trackerId));
    return {
      command,
      currentVersion: tracker.firmware,
      latestVersion: tracker.firmwareLatest,
    };
  });
}

// Firmware versions

export async function saveFirmwareVersion(
  payload: FirmwareVersionPayload,
): Promise<ActionResult<unknown>> {
  return mutate(() => api.post<unknown>("/v1/firmware-versions", payload));
}
