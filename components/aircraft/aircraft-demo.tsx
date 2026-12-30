"use client";

import type {
  Aircraft,
  AircraftEvent,
  AircraftTrailPoint,
  CameraMode,
  AircraftMapApi,
  AircraftUpdate,
  AirfieldLayout,
  FlightZone,
} from "@/types/aircraft";
import type { Alert } from "@/types/alerts";
import type {
  LiveTrackingKpis,
  TimelineEvent,
  TrackedPosition,
} from "@/types/tracking";

import dynamic from "next/dynamic";
import type { AircraftMapLabels } from "@/components/aircraft/aircraft-map";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isActiveAlert,
  toAircraftEvent,
  toAircraftUpdate,
  toLiveAlert,
  type LiveAlert,
  type LivePositions,
  type TrackingDirectory,
} from "@/lib/aircraft/live-tracking";
import {
  useChannelEvents,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import { eventColor, findTrailPoint, isMapEvent } from "@/lib/aircraft/events";
import { useEventLabel } from "@/components/aircraft/aircraft-events";
import { getPrimaryZoneStatus } from "@/lib/aircraft/zones";
import { isValidFix } from "@/lib/aircraft/motion";
import { FALCON_AIRPORT } from "@/lib/aircraft/flight-zones";
import { Minimize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AircraftControls } from "@/components/aircraft/aircraft-controls";
import { MapNavControls } from "@/components/aircraft/map-nav-controls";
import { AircraftInfoPanel } from "@/components/aircraft/aircraft-info-panel";
import { FullscreenBar } from "@/components/aircraft/fullscreen-bar";
import { AircraftKpis } from "@/components/aircraft/aircraft-kpis";
import { AircraftAlerts } from "@/components/aircraft/aircraft-alerts";

function MapLoading() {
  const t = useTranslations("AircraftDemo");
  return (
    <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
      {t("loadingGlobe")}
    </div>
  );
}

// Cesium needs window/WebGL, so the map is loaded in the browser only.
const AircraftMap = dynamic(
  () => import("@/components/aircraft/aircraft-map"),
  {
    ssr: false,
    loading: () => <MapLoading />,
  },
);

type AircraftDemoProps = {
  // Google Photorealistic 3D Tiles key; the map falls back to Cesium ion
  // without it. Can later come per customer from the backend instead.
  googleMapsApiKey?: string;
  hasMapKey: boolean;
  /** Last known position of every tracked aircraft (GET /v1/tracking/live). */
  initialAircraft: AircraftUpdate[];
  /** Names behind the ids in realtime messages. */
  directory: TrackingDirectory;
  /** Recent route of each aircraft, by aircraft id (…/{aircraft}/trail). */
  trails: Record<string, AircraftTrailPoint[]>;
  /** Recent events of all aircraft, oldest first (…/live/timeline). */
  events: AircraftEvent[];
  /** Airspace to draw (GET /v1/tracking/live). */
  zones: FlightZone[];
  /** Fleet counters from the snapshot (GET /v1/tracking/live). */
  kpis: LiveTrackingKpis;
  /** Home aerodrome (runway, circuit), drawn on the map. */
  airfield: AirfieldLayout | null;
  /** Alerts active when the snapshot was taken. */
  alerts: LiveAlert[];
  /** No position for this long marks an aircraft's signal as lost. */
  signalLossTimeoutSec?: number;
  /** Backend clock when the snapshot was taken, Unix ms. */
  serverTime: number;
};

// Positions, alerts and events arrive over the realtime connection. The
// snapshot is still fetched: often while that connection is down, rarely
// while it is up (counters, and anything a reconnect missed).
const POLL_INTERVAL_MS = 3_000;
const RESYNC_INTERVAL_MS = 60_000;

// Client side of the home page: the Cesium map and its live state.
// Data fetched by the server page is passed in as props.
export function AircraftDemo({
  googleMapsApiKey,
  hasMapKey,
  initialAircraft,
  directory,
  trails,
  events: initialEvents,
  zones,
  airfield,
  alerts: initialAlerts,
  kpis: initialKpis,
  signalLossTimeoutSec,
  serverTime,
}: AircraftDemoProps) {
  const t = useTranslations("AircraftDemo");
  const [mapApi, setMapApi] = useState<AircraftMapApi | null>(null);
  const [kpis, setKpis] = useState(initialKpis);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [events, setEvents] = useState(initialEvents);
  // Where events that arrived live happened (the loaded routes end before
  // them): the aircraft's position when the event came in.
  const [liveEventPoints, setLiveEventPoints] = useState(
    () => new Map<string, AircraftTrailPoint>(),
  );
  const realtime = useRealtimeStatus();
  // Latest state of every aircraft, keyed by id. Kept in a ref so the
  // per-second updates of aircraft nobody is looking at don't re-render.
  const aircraftById = useRef(new Map<string, Aircraft>());
  // Who is on the map; only changes when an aircraft appears.
  const [aircraftList, setAircraftList] = useState<Aircraft[]>([]);
  const [selectedAircraft, setSelectedAircraft] = useState<Aircraft | null>(
    null,
  );
  const selectedAircraftId = selectedAircraft?.id ?? null;
  const zoneStatus = selectedAircraft
    ? getPrimaryZoneStatus(selectedAircraft.currentPosition, zones)
    : null;
  // Behind the first aircraft on the map (it is selected as it appears).
  const [cameraMode, setCameraMode] = useState<CameraMode>("follow");
  // Full screen: only the map and the aircraft, no panels or buttons but
  // one to leave. Also works where the browser has no Fullscreen API
  // (iPhone): the map then just covers the page.
  const rootRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const enterFullscreen = useCallback(() => {
    setFullscreen(true);
    setCameraMode("follow");
    rootRef.current?.requestFullscreen?.().catch(() => {});
  }, []);
  const exitFullscreen = useCallback(() => {
    setFullscreen(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    if (!fullscreen) return;
    // Esc in real full screen: the browser leaves it; follow it.
    const onChange = () => {
      if (!document.fullscreenElement) setFullscreen(false);
    };
    // Esc without the Fullscreen API.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") exitFullscreen();
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, [fullscreen, exitFullscreen]);
  const [paused, setPaused] = useState(false);
  const [showAirfield, setShowAirfield] = useState(true);
  const [showZones, setShowZones] = useState(true);
  // Off by default: on circuit sessions the whole route is 15 overlapping
  // loops (ET-37).
  const [fullTrack, setFullTrack] = useState(false);
  const center = useMemo(
    () => airfield?.referencePoint ?? FALCON_AIRPORT,
    [airfield],
  );

  // Read by updateAircraft without making it change on every event.
  const eventsRef = useRef(events);
  useEffect(() => {
    eventsRef.current = events;
  });

  /**
   * Routes on the map belong to the flight in progress only: they start with
   * it and are cleared once it ends (engine shut down), instead of piling up.
   * Past flights are on the Flight History page.
   */
  const showFlightRoute = useCallback(
    (
      id: string,
      flightId: string | null,
      reportedAt: number | undefined,
      isFirstReport: boolean,
    ) => {
      if (!mapApi) return;
      if (!flightId) {
        mapApi.setFlightStart(id, null);
        mapApi.setTrail(id, []);
        return;
      }
      // The flight began at its first event (engine start); if that isn't
      // loaded, now for a flight that starts while watching, or unknown for
      // one already under way when the page opened.
      const eventTimes = eventsRef.current
        .filter((e) => e.aircraftId === id && e.flightId === flightId)
        .map((e) => e.timestamp);
      const start = eventTimes.length
        ? Math.min(...eventTimes)
        : isFirstReport
          ? undefined
          : reportedAt;
      mapApi.setFlightStart(id, start);
      const loaded = trails[id] ?? [];
      mapApi.setTrail(
        id,
        start === undefined
          ? loaded
          : loaded.filter((point) => point.timestamp >= start),
      );
    },
    [mapApi, trails],
  );

  // Single entry point for tracking data: snapshot, polling and realtime.
  const updateAircraft = useCallback(
    (update: AircraftUpdate) => {
      const { id, altitude, speed } = update;
      const known = aircraftById.current.get(id);
      // Polling returns the same position until the tracker reports again,
      // and realtime may repeat one around a reconnect.
      // A snapshot can also be older than what realtime already delivered.
      if (
        known &&
        update.timestamp !== undefined &&
        update.timestamp <= known.currentPosition.timestamp
      ) {
        return;
      }
      mapApi?.updateAircraft(update);
      // No GPS fix: the tracker repeats the last lat/lon with altitude 0.
      // Keep showing the last good position, marked as GPS lost.
      const gpsLost = !isValidFix({ altitudeFt: altitude });
      const shown = gpsLost && known ? known.currentPosition : update;
      const aircraft: Aircraft = {
        id,
        name: update.name ?? known?.name ?? id,
        callsign: update.callsign ?? known?.callsign,
        // Polled updates don't carry the tracker model; keep the known one.
        details: update.details
          ? {
              ...update.details,
              trackerModel:
                update.details.trackerModel ?? known?.details?.trackerModel,
              trackerPower:
                update.details.trackerPower ?? known?.details?.trackerPower,
              gpsLost,
            }
          : known?.details && { ...known.details, gpsLost },
        modelUrl: update.modelUrl ?? known?.modelUrl,
        modelScale: update.modelScale ?? known?.modelScale,
        currentPosition: {
          lat: shown.lat,
          lng: shown.lng,
          altitude: shown.altitude,
          speed: gpsLost ? 0 : speed,
          heading: shown.heading,
          timestamp: update.timestamp ?? Date.now(),
        },
      };
      aircraftById.current.set(id, aircraft);

      const flightId = aircraft.details?.flightId ?? null;
      if (!known || flightId !== (known.details?.flightId ?? null)) {
        showFlightRoute(id, flightId, update.timestamp, !known);
      }

      if (!known) setAircraftList(Array.from(aircraftById.current.values()));
      // Refresh the info panel if this is the selected aircraft; the first
      // aircraft to report is selected automatically.
      setSelectedAircraft((selected) =>
        !selected || selected.id === id ? aircraft : selected,
      );
    },
    [mapApi, showFlightRoute],
  );

  const selectAircraft = useCallback((id: string) => {
    setSelectedAircraft(aircraftById.current.get(id) ?? null);
  }, []);

  // ?aircraft=<id> (e.g. "Show on map" in a notification): select it and
  // fly there, once it is on the map.
  const requestedAircraft = useSearchParams().get("aircraft");
  const shownRequest = useRef<string | null>(null);
  useEffect(() => {
    if (!mapApi || !requestedAircraft) return;
    if (shownRequest.current === requestedAircraft) return;
    const aircraft = aircraftById.current.get(requestedAircraft);
    if (!aircraft) return; // not reported yet; retried as aircraft appear
    shownRequest.current = requestedAircraft;
    setCameraMode("free");
    selectAircraft(requestedAircraft);
    mapApi.flyTo(aircraft.currentPosition);
  }, [mapApi, requestedAircraft, aircraftList, selectAircraft]);

  // Put the snapshot from the server on the map once it is ready.
  useEffect(() => {
    if (!mapApi) return;
    mapApi.setClockOffset(serverTime - Date.now());
    // Each aircraft's route is drawn by updateAircraft (its flight only).
    for (const update of initialAircraft) updateAircraft(update);
  }, [mapApi, initialAircraft, updateAircraft, serverTime]);

  // Then keep it live: realtime messages (below), plus the snapshot.
  const realtimeConnected = realtime === "connected";
  useEffect(() => {
    if (!mapApi) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const interval = realtimeConnected ? RESYNC_INTERVAL_MS : POLL_INTERVAL_MS;

    const poll = async () => {
      // Hidden tabs don't need positions; resume on the next tick.
      if (document.visibilityState === "visible") {
        try {
          const sentAt = Date.now();
          const response = await fetch("/api/tracking/live", {
            cache: "no-store",
            signal: controller.signal,
          });
          if (response.ok) {
            const live: LivePositions = await response.json();
            // The snapshot was taken somewhere during the request.
            mapApi.setClockOffset(live.serverTime - (sentAt + Date.now()) / 2);
            for (const update of live.aircraft) updateAircraft(update);
            setKpis(live.kpis);
            setAlerts(live.alerts);
          } else if (response.status === 401) {
            // Session ended: reloading sends the user to sign in.
            window.location.reload();
            return;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          console.error("[live] Polling failed", error);
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, interval);
    };
    // Right away when the connection comes back (catch up on what it
    // missed) or drops (don't wait a minute); otherwise after one interval.
    timer = setTimeout(poll, realtimeConnected ? 0 : POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [mapApi, updateAircraft, realtimeConnected]);

  // Realtime messages (private channel "tracking").
  useChannelEvents("tracking", {
    "position.updated": (position: TrackedPosition) => {
      updateAircraft(toAircraftUpdate(position, directory));
    },
    "alert.raised": (alert: Alert) => applyAlert(alert),
    "alert.updated": (alert: Alert) => applyAlert(alert),
    "timeline.event": (message: TimelineEvent) => {
      const event = toAircraftEvent(message);
      setEvents((list) =>
        list.some((e) => e.id === event.id)
          ? list
          : [...list, event].sort((a, b) => a.timestamp - b.timestamp),
      );
      const position = aircraftById.current.get(event.aircraftId);
      if (position) {
        const { lat, lng, altitude } = position.currentPosition;
        setLiveEventPoints((points) =>
          new Map(points).set(event.id, {
            lat,
            lng,
            altitude,
            timestamp: event.timestamp,
            status: position.details?.status ?? null,
          }),
        );
      }
    },
  });

  /** Adds, updates or removes an alert in the active list. */
  function applyAlert(alert: Alert) {
    setAlerts((list) => {
      const others = list.filter((item) => item.id !== alert.id);
      const next = isActiveAlert(alert)
        ? [toLiveAlert(alert, directory), ...others].sort(
            (a, b) => b.triggeredAt - a.triggeredAt,
          )
        : others;
      setKpis((current) => ({ ...current, activeAlerts: next.length }));
      return next;
    });
  }

  // Events of the selected aircraft, and where each one happened.
  const selectedEvents = useMemo(
    () => events.filter((event) => event.aircraftId === selectedAircraftId),
    [events, selectedAircraftId],
  );
  const eventPositions = useMemo(() => {
    const trail = selectedAircraftId ? (trails[selectedAircraftId] ?? []) : [];
    const positions = new Map<string, AircraftTrailPoint>();
    for (const event of selectedEvents) {
      const point =
        liveEventPoints.get(event.id) ?? findTrailPoint(trail, event.timestamp);
      if (point) positions.set(event.id, point);
    }
    return positions;
  }, [selectedEvents, selectedAircraftId, trails, liveEventPoints]);
  const locatableEvents = useMemo(
    () => new Set(eventPositions.keys()),
    [eventPositions],
  );

  // Markers for the selected aircraft's takeoffs, landings and warnings,
  // in the flight in progress (none between flights, like its route).
  const eventLabel = useEventLabel();
  const currentFlightId = selectedAircraft?.details?.flightId ?? null;
  useEffect(() => {
    mapApi?.setMarkers(
      selectedEvents.flatMap((event) => {
        if (!currentFlightId || event.flightId !== currentFlightId) return [];
        const point = eventPositions.get(event.id);
        if (!point || !isMapEvent(event)) return [];
        return [
          {
            id: event.id,
            lat: point.lat,
            lng: point.lng,
            altitude: point.altitude,
            label: eventLabel(event),
            color: eventColor(event),
          },
        ];
      }),
    );
  }, [mapApi, selectedEvents, eventPositions, eventLabel, currentFlightId]);

  // Drawn on the map itself; memoized so the map keeps the same object.
  const format = useFormatter();
  const mapLabels = useMemo<AircraftMapLabels>(
    () => ({
      gpsLost: t("map.gpsLost"),
      loading: t("map.loading"),
      // "12 s", "5 min", "3 hr", "2 days": the feed may have stopped long ago.
      dataAge: (seconds) => {
        const [value, unit] =
          seconds < 120
            ? [seconds, "second"]
            : seconds < 7_200
              ? [Math.round(seconds / 60), "minute"]
              : seconds < 172_800
                ? [Math.round(seconds / 3_600), "hour"]
                : [Math.round(seconds / 86_400), "day"];
        return t("map.dataAge", {
          age: format.number(value, { style: "unit", unit, unitDisplay: "short" }),
        });
      },
    }),
    [t, format],
  );

  const showEvent = useCallback(
    (event: AircraftEvent) => {
      const point = eventPositions.get(event.id);
      if (!point) return;
      setCameraMode("free");
      mapApi?.flyTo(point);
    },
    [mapApi, eventPositions],
  );

  return (
    // Fills the shell's content area (see components/layout/app-shell.tsx).
    <div
      ref={rootRef}
      className={cn(
        "dark inset-0 overflow-hidden bg-black text-foreground",
        fullscreen ? "fixed z-50" : "absolute",
      )}
    >
      <AircraftMap
        center={center}
        googleMapsApiKey={googleMapsApiKey}
        zones={zones}
        airfield={airfield}
        showAirfield={showAirfield}
        showZones={showZones}
        fullTrack={fullTrack}
        selectedAircraftId={selectedAircraftId}
        cameraMode={cameraMode}
        paused={paused}
        labels={mapLabels}
        staleAfterS={signalLossTimeoutSec}
        onSelectAircraft={selectAircraft}
        onReady={setMapApi}
      />

      {/* Phones: controls on top, info panel docked at the bottom (above the
          Cesium credits). Wider screens: panel and controls side by side. */}
      {fullscreen && (
        <div className="absolute start-3 top-3 sm:start-4 sm:top-4">
          <FullscreenBar
            aircraftList={aircraftList}
            selectedId={selectedAircraftId}
            following={cameraMode === "follow"}
            onFollowAircraft={(id) => {
              selectAircraft(id);
              setCameraMode("follow");
            }}
            onFollowingChange={(follow) =>
              setCameraMode(follow ? "follow" : "free")
            }
          />
        </div>
      )}
      {fullscreen && (
        <div className="absolute end-3 top-3 sm:end-4 sm:top-4">
          <Button
            size="sm"
            variant="ghost"
            className="bg-card/50 opacity-60 backdrop-blur-md transition-opacity hover:opacity-100 focus-visible:opacity-100"
            onClick={exitFullscreen}
          >
            <Minimize2 data-icon="inline-start" />
            {t("exitFullscreen")}
          </Button>
        </div>
      )}
      <div
        className={cn(
          "pointer-events-none absolute inset-0 flex flex-col-reverse justify-between gap-3 p-3 pb-9 sm:flex-row sm:items-start sm:p-4",
          fullscreen && "hidden",
        )}
      >
        <div className="pointer-events-auto flex w-full flex-col gap-2 sm:max-h-full sm:w-72">
          <AircraftKpis kpis={kpis} />
          <AircraftInfoPanel
            aircraftList={aircraftList}
            aircraft={selectedAircraft}
            zoneStatus={zoneStatus}
            paused={paused}
            signalLossTimeoutSec={signalLossTimeoutSec}
            following={cameraMode === "follow"}
            onToggleFollow={() =>
              setCameraMode((mode) => (mode === "follow" ? "free" : "follow"))
            }
            events={selectedEvents}
            locatableEvents={locatableEvents}
            onSelectEvent={showEvent}
            onSelectAircraft={selectAircraft}
          />
          <AircraftAlerts alerts={alerts} onSelectAircraft={selectAircraft} />
        </div>
        <div className="pointer-events-auto self-end sm:self-auto">
          <AircraftControls
            cameraMode={cameraMode}
            paused={paused}
            showAirfield={showAirfield}
            onShowAirfieldChange={setShowAirfield}
            showZones={showZones}
            onShowZonesChange={setShowZones}
            fullTrack={fullTrack}
            onFullTrackChange={setFullTrack}
            onCameraModeChange={setCameraMode}
            onResetCamera={() => {
              setCameraMode("free");
              mapApi?.resetCamera();
            }}
            onPausedChange={setPaused}
            onFullscreen={enterFullscreen}
          />
        </div>
      </div>

      {/* Zoom and rotate, at the side of the map (clear of the panels). */}
      {mapApi && !fullscreen && (
        <div className="pointer-events-none absolute inset-y-0 end-3 flex items-center sm:end-4">
          <div className="pointer-events-auto">
            <MapNavControls onNudge={mapApi.nudgeCamera} />
          </div>
        </div>
      )}

      {!hasMapKey && (
        <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center px-4 sm:top-auto sm:bottom-10">
          <p className="rounded-md bg-amber-500/15 px-3 py-1.5 text-xs text-amber-200 ring-1 ring-amber-500/30 backdrop-blur">
            {t("mapKeyMissing", {
              googleVariable: "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY",
              ionVariable: "NEXT_PUBLIC_CESIUM_ION_TOKEN",
              file: ".env.local",
            })}
          </p>
        </div>
      )}
    </div>
  );
}
