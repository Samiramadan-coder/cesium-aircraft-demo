"use client";

import { ArrowDown, ArrowUp, Navigation } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { pointIndexAt } from "@/lib/flights/phase";
import type { ReplayGap, ReplayPoint } from "@/types/flights";

/** The flight's state at `time`, between the two points around it. */
function stateAt(points: ReplayPoint[], gaps: ReplayGap[], time: number) {
  const i = pointIndexAt(points, time);
  const a = points[i];
  const b = points[i + 1];
  const inGap = gaps.some((gap) => time > gap.from && time < gap.to);
  // In a gap nothing is known in between: hold the last point.
  if (!b || inGap || b.afterGap) return { point: a, inGap };
  const t = Math.min(1, Math.max(0, (time - a.time) / (b.time - a.time)));
  const lerp = (x: number, y: number) => x + (y - x) * t;
  const turn = ((b.headingDeg - a.headingDeg + 540) % 360) - 180;
  return {
    point: {
      ...a,
      altitudeFt: lerp(a.altitudeFt, b.altitudeFt),
      heightAglFt: lerp(a.heightAglFt, b.heightAglFt),
      groundSpeedKt: lerp(a.groundSpeedKt, b.groundSpeedKt),
      verticalSpeedFpm: lerp(a.verticalSpeedFpm, b.verticalSpeedFpm),
      headingDeg: (a.headingDeg + turn * t + 360) % 360,
    },
    inGap,
  };
}

/** Climb or descent slower than this reads as level, feet per minute. */
const LEVEL_FPM = 100;

type HudItem = {
  key: "altitude" | "agl" | "speed" | "heading" | "verticalSpeed";
  value: string;
  unit: string;
  icon?: React.ReactNode;
};

/**
 * Instruments over the replay in the follow view: altitude, height above
 * the ground, ground speed, heading and climb rate at the replay time.
 */
export default function FlightHud({
  points,
  gaps,
  time,
}: {
  points: ReplayPoint[];
  gaps: ReplayGap[];
  time: number;
}) {
  const t = useTranslations("Flights.details.player.hud");
  const format = useFormatter();
  if (points.length === 0) return null;
  const { point, inGap } = stateAt(points, gaps, time);
  const number = (value: number) => format.number(Math.round(value));
  const climbing = point.verticalSpeedFpm > LEVEL_FPM;
  const descending = point.verticalSpeedFpm < -LEVEL_FPM;

  const items: HudItem[] = [
    { key: "altitude", value: number(point.altitudeFt), unit: t("units.ft") },
    { key: "agl", value: number(point.heightAglFt), unit: t("units.ft") },
    { key: "speed", value: number(point.groundSpeedKt), unit: t("units.kt") },
    {
      key: "heading",
      value: `${String(Math.round(point.headingDeg) % 360).padStart(3, "0")}°`,
      unit: "",
      icon: (
        <Navigation
          className="size-3"
          style={{ transform: `rotate(${point.headingDeg - 45}deg)` }}
          aria-hidden
        />
      ),
    },
    {
      key: "verticalSpeed",
      value: number(Math.abs(point.verticalSpeedFpm)),
      unit: t("units.fpm"),
      icon: climbing ? (
        <ArrowUp className="size-3 text-emerald-300" aria-hidden />
      ) : descending ? (
        <ArrowDown className="size-3 text-amber-300" aria-hidden />
      ) : null,
    },
  ];

  return (
    <div
      className={`pointer-events-none absolute top-3 end-3 flex gap-px overflow-hidden rounded-md bg-black/55 text-white ${inGap ? "opacity-60" : ""}`}
      aria-label={t("label")}
    >
      {items.map((item) => (
        <div key={item.key} className="min-w-16 px-2.5 py-1.5 text-center">
          <div className="text-[10px] uppercase tracking-wide text-white/60">
            {t(item.key)}
          </div>
          <div
            className="flex items-center justify-center gap-1 text-sm font-semibold tabular-nums"
          >
            {item.icon}
            {item.value}
            {item.unit && <span className="text-[10px] font-normal text-white/60">{item.unit}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
