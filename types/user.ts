/** Roles as returned by `/v1/users` and `/v1/auth/me`. */
export type UserRole = "super_admin" | "operations" | "engineer" | "viewer";

/** The signed-in user, as shown in the header. */
export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  locale: "en" | "ar";
  canManageFleet: boolean;
  permissions: {
    manageFleet: boolean;
    manageOperations: boolean;
    manageMaintenance: boolean;
    manageUsers: boolean;
  };
  /** Saved UI settings; `/v1/auth/me` sends `[]` until something is saved. */
  preferences?: UserPreferences | [];
};

/** Live-map settings kept in `preferences.map`. */
export type MapPreferences = {
  basemap: string;
  mode: "2d" | "3d";
  showZones: boolean;
  showCircuit: boolean;
  showTrails: boolean;
  showLabels: boolean;
};

export type UserPreferences = {
  muteToasts: boolean;
  map: Partial<MapPreferences>;
};

/** Body of `PUT /v1/auth/me/preferences`; `map` is merged with what is saved. */
export type PreferencesPayload = Partial<{
  locale: CurrentUser["locale"];
  muteToasts: boolean;
  map: Partial<MapPreferences>;
}>;

/**
 * What a user may change, from the login response and `/v1/auth/me`.
 * Everyone signed in can view every page except administration.
 * - manageFleet: aircraft, pilots, trackers and firmware versions
 * - manageOperations: zones, tracking settings, aerodrome, alerts and rules
 * - manageMaintenance: logging maintenance on engine hours
 * - manageUsers: the administration pages (staff, alert recipients)
 */
export type Permission = keyof CurrentUser["permissions"];

/** A row of `/v1/users`. */
export type StaffMember = Omit<CurrentUser, "preferences">;

/** Body of `POST /v1/users`. */
export type StaffPayload = Pick<
  StaffMember,
  "name" | "email" | "role" | "locale"
> & { password: string };
