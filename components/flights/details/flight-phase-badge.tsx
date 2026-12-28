"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  CircleParking,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  Route,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { FlightPhase } from "@/lib/flights/phase";

const STYLE: Record<FlightPhase, { icon: LucideIcon; className: string }> = {
  parked: { icon: CircleParking, className: "bg-neutral-600/85" },
  taxi: { icon: Route, className: "bg-sky-700/85" },
  takeoff: { icon: PlaneTakeoff, className: "bg-emerald-600/90" },
  climb: { icon: ArrowUpRight, className: "bg-teal-600/85" },
  cruise: { icon: Plane, className: "bg-blue-600/85" },
  descent: { icon: ArrowDownRight, className: "bg-amber-600/85" },
  landing: { icon: PlaneLanding, className: "bg-violet-600/90" },
};

/**
 * The flight phase at the replay time, over the top middle of the map; on a
 * narrow map (phone, tablet), below the HUD so the two don't overlap.
 */
export default function FlightPhaseBadge({ phase }: { phase: FlightPhase }) {
  const t = useTranslations("Flights.details.player.phase");
  const { icon: Icon, className } = STYLE[phase];
  return (
    <div
      className={`pointer-events-none absolute top-[4.5rem] left-1/2 @4xl:top-3 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-white shadow-sm transition-colors duration-500 ${className}`}
      role="status"
      aria-label={t("label", { phase: t(phase) })}
    >
      <Icon className="size-3.5 rtl:-scale-x-100" aria-hidden />
      {t(phase)}
    </div>
  );
}
