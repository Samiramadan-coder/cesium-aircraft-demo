"use server";

import { api } from "@/lib/api/client";
import type { ActionResult } from "@/lib/api/errors";
import { runMutation } from "@/lib/actions/run-mutation";
import type { StaffPayload } from "@/types/user";

export async function addStaffMember(
  payload: StaffPayload,
): Promise<ActionResult<unknown>> {
  return runMutation("/[locale]/(main)/administration", "page", () =>
    api.post<unknown>("/v1/users", payload),
  );
}
