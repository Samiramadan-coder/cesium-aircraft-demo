import { CircuitBoard, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/auth/permissions-provider";
import type { FirmwareVersion, KPIS, Tracker } from "@/types/trackers";
import { isExternallyPowered } from "./shared";
import FirmwareVersions from "./firmware-versions";
import TrackerForm from "./tracker-form";

export default function Header({
  kpis,
  trackers,
  firmwareVersions,
}: {
  kpis: KPIS;
  /** All trackers, to leave those on aircraft power out of the battery average. */
  trackers: Tracker[];
  /** Latest release per model; also the model list for the add form. */
  firmwareVersions: FirmwareVersion[];
}) {
  const t = useTranslations("Trackers");
  const format = useFormatter();

  const percent = (value: number) =>
    format.number(value / 100, { style: "percent", maximumFractionDigits: 0 });

  // The API averages every tracker, so externally powered ones (0 %) pull
  // it down; average only the ones that really run on a battery.
  const onBattery = trackers.filter(
    (tracker) =>
      !isExternallyPowered(tracker) && tracker.batteryPercent != null,
  );
  const avgBattery =
    onBattery.length > 0
      ? percent(
          onBattery.reduce((sum, item) => sum + (item.batteryPercent ?? 0), 0) /
            onBattery.length,
        )
      : trackers.length > 0
        ? t("power.external")
        : percent(kpis.avgBattery);

  const cards = [
    { key: "total", value: format.number(kpis.total) },
    { key: "online", value: format.number(kpis.online), tone: "text-success" },
    {
      key: "offline",
      value: format.number(kpis.offline),
      tone: kpis.offline > 0 ? "text-danger" : undefined,
    },
    { key: "notInstalled", value: format.number(kpis.notInstalled) },
    { key: "avgSignal", value: percent(kpis.avgSignal) },
    { key: "avgBattery", value: avgBattery },
    {
      key: "firmwareOutdated",
      value: format.number(kpis.firmwareOutdated),
      tone: kpis.firmwareOutdated > 0 ? "text-primary" : undefined,
    },
  ] as const;

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {cards.map((card) => (
          <div
            key={card.key}
            className="rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10"
          >
            <p className="text-xs text-foreground-2">{t(`kpis.${card.key}`)}</p>
            <p
              className={cn(
                "mt-1 text-2xl font-semibold tabular-nums text-foreground",
                "tone" in card && card.tone,
              )}
            >
              {card.value}
            </p>
          </div>
        ))}
      </div>

      <Can permission="manageFleet">
        <div className="flex flex-wrap items-center justify-end gap-3">
          <FirmwareVersions
            versions={firmwareVersions}
            trigger={
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="border-border bg-card text-foreground hover:bg-card-2"
              >
                <CircuitBoard />
                {t("firmwareVersions.button")}
              </Button>
            }
          />

          <TrackerForm
            models={firmwareVersions.map((item) => item.model)}
            trigger={
              <Button type="button" size="lg">
                <Plus />
                {t("addDevice")}
              </Button>
            }
          />
        </div>
      </Can>
    </section>
  );
}
