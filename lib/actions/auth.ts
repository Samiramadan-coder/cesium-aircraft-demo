"use server";

import { api } from "@/lib/api/client";
import type { CurrentUser, PreferencesPayload } from "@/types/user";
import { redirect } from "next/navigation";
import { resolveLocale } from "@/lib/api/locale";
import { clearAuthToken, setAuthToken } from "@/lib/api/auth-token";
import type { LoginValues } from "@/lib/validations/auth";
import {
  runAction,
  toActionResult,
  type ActionFailure,
  type ActionResult,
} from "@/lib/api/errors";
import {
  HOME_PATH,
  SIGN_IN_PATH,
  localizePath,
  safeCallbackUrl,
} from "@/lib/auth-routes";

const LOGIN_ENDPOINT = "/v1/auth/login";
const LOGOUT_ENDPOINT = "/v1/auth/logout";
const PREFERENCES_ENDPOINT = "/v1/auth/me/preferences";

// `user` (role + permissions) is the same object `/v1/auth/me` returns;
// the app reads it from there on every navigation (lib/auth/current-user),
// so permission changes apply without signing in again
type LoginResponse = {
  token: string;
  /** Epoch ms when the token stops working (30 days). */
  expiresAt?: number | null;
  user: CurrentUser;
};

// Names the token on the backend's list of the user's sessions
const DEVICE_NAME = "web";

// On success sets the auth cookie and redirects (to `callbackUrl` when it's
// a safe same-site path), so it only ever returns a failure
export async function login(
  values: LoginValues,
  callbackUrl?: string | null,
): Promise<ActionFailure> {
  try {
    const response = await api.post<LoginResponse>(
      LOGIN_ENDPOINT,
      { ...values, deviceName: DEVICE_NAME },
      // Public endpoint; a 401 here means wrong credentials, not an
      // expired session
      {
        auth: false,
        skipAuthRedirect: true,
      },
    );

    if (!response.token) {
      console.error("[auth] Login response has no token", response);
      throw new Error("Login response has no token");
    }

    // Keep the cookie as long as the token works, so closing the browser
    // doesn't sign out. Without `expiresAt` it stays a session cookie.
    const maxAge = response.expiresAt
      ? Math.floor((response.expiresAt - Date.now()) / 1000)
      : undefined;
    await setAuthToken(response.token, {
      maxAge: maxAge && maxAge > 0 ? maxAge : undefined,
    });
  } catch (error) {
    return toActionResult(error);
  }

  const locale = await resolveLocale();
  redirect(safeCallbackUrl(callbackUrl, localizePath(HOME_PATH, locale)));
}

// Saves UI preferences on the backend. `locale` also sets the language of
// server-made text (alert titles, notifications pushed over Reverb), which
// the per-request Accept-Language can't reach
export async function savePreferences(
  payload: PreferencesPayload,
): Promise<ActionResult<CurrentUser>> {
  return runAction(() =>
    api.put<CurrentUser>(PREFERENCES_ENDPOINT, payload),
  );
}

// Revokes the token on the backend, then clears the cookie and goes to the
// login page. A failed (or already expired) logout still signs out locally,
// so the user is never left stuck signed in
export async function logout(): Promise<void> {
  try {
    await api.post(LOGOUT_ENDPOINT, undefined, { skipAuthRedirect: true });
  } catch (error) {
    console.error("[auth] Logout request failed", error);
  }

  await clearAuthToken();

  const locale = await resolveLocale();
  redirect(localizePath(SIGN_IN_PATH, locale));
}
