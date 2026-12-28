import "server-only";

import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/lib/api/errors";

/**
 * Runs a change like `runAction` and, when it succeeds, refreshes `path`
 * (a route pattern such as "/[locale]/(main)/zones"), so the pages under it
 * render the new data.
 */
export async function runMutation<T>(
  path: string,
  type: "layout" | "page",
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  const result = await runAction(fn);
  if (result.ok) revalidatePath(path, type);
  return result;
}
