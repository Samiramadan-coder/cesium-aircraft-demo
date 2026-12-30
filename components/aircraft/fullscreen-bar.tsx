"use client";

import type { Aircraft } from "@/types/aircraft";
import { useTranslations } from "next-intl";
import { LocateFixed, Move3d } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The only controls left in full screen: pick an aircraft (which also
 * starts following it) and switch between following and the free camera.
 * Faded until hovered, like the exit button, so the map stays in front.
 */
export function FullscreenBar({
  aircraftList,
  selectedId,
  following,
  onFollowAircraft,
  onFollowingChange,
}: {
  aircraftList: Aircraft[];
  selectedId: string | null;
  following: boolean;
  onFollowAircraft: (id: string) => void;
  onFollowingChange: (following: boolean) => void;
}) {
  const t = useTranslations("AircraftDemo");
  const tControls = useTranslations("AircraftControls");
  if (aircraftList.length === 0) return null;

  return (
    <div
      role="toolbar"
      aria-label={t("chooseAircraft")}
      className="flex max-w-[calc(100vw-12rem)] items-center gap-1 overflow-x-auto rounded-lg bg-card/50 p-1 opacity-60 backdrop-blur-md transition-opacity hover:opacity-100 focus-within:opacity-100"
    >
      {aircraftList.map(({ id, name, callsign }) => {
        const active = id === selectedId;
        return (
          <Button
            key={id}
            size="sm"
            variant={active ? "default" : "ghost"}
            aria-pressed={active}
            className="shrink-0 font-mono"
            onClick={() => onFollowAircraft(id)}
          >
            {callsign ?? name}
          </Button>
        );
      })}
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />
      <Button
        size="sm"
        variant={following ? "default" : "ghost"}
        aria-pressed={following}
        className="shrink-0"
        onClick={() => onFollowingChange(!following)}
      >
        {following ? (
          <LocateFixed data-icon="inline-start" />
        ) : (
          <Move3d data-icon="inline-start" />
        )}
        {following ? tControls("follow") : tControls("free")}
      </Button>
    </div>
  );
}
