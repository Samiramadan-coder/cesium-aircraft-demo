import { TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { FlightAlert } from "@/types/flights";
import { EMPTY } from "@/components/common/data-table";

/**
 * The flight's zone events, under the replay and across the page width: a
 * long list in the sidebar left a large empty area beside it.
 */
export default function ZoneEvents({ alerts }: { alerts: FlightAlert[] }) {
  const t = useTranslations("Flights.details.zoneEvents");
  const format = useFormatter();

  const time = (ms: number | null) =>
    ms ? format.dateTime(ms, { hour: "numeric", minute: "2-digit" }) : EMPTY;

  const sorted = [...alerts].sort((a, b) => a.triggeredAt - b.triggeredAt);

  return (
    <section className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <h2 className="mb-3 text-sm font-semibold text-foreground">
        {t("title")}
      </h2>
      {sorted.length === 0 ? (
        <p className="text-sm text-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map((alert) => (
            <li key={alert.id} className="flex gap-2.5 text-sm">
              <TriangleAlert
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  alert.severity === "critical" ? "text-danger" : "text-primary",
                )}
              />
              <div className="min-w-0">
                <p className="text-foreground">{alert.title}</p>
                <p className="text-xs text-foreground-2">
                  {time(alert.triggeredAt)}
                  {alert.durationSec != null && (
                    <>
                      {" · "}
                      {t("duration", {
                        value: format.number(alert.durationSec / 60, {
                          maximumFractionDigits: 1,
                        }),
                      })}
                    </>
                  )}
                  {alert.location && <> · {alert.location}</>}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
