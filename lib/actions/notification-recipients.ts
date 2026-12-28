"use server";

import { api } from "@/lib/api/client";
import type { ActionResult } from "@/lib/api/errors";
import { runMutation } from "@/lib/actions/run-mutation";
import type { NotificationRecipientPayload } from "@/types/notification-recipients";

export async function addNotificationRecipient(
  payload: NotificationRecipientPayload,
): Promise<ActionResult<unknown>> {
  return runMutation(
    "/[locale]/(main)/administration/alert-recipients",
    "page",
    () => api.post<unknown>("/v1/notification-recipients", payload),
  );
}
