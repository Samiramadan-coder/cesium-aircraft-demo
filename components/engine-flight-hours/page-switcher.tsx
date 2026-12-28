"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/navigation";
import { PageTabs, activeTab } from "@/components/common/page-tabs";
import type { MaintenanceAircraftOption } from "@/types/engine-flight-hours";
import { DailyLogSearch, MaintenanceFilters, PeriodFilter } from "./filters";

const BASE = "/engine-hours";
const DAILY_LOG = `${BASE}/daily-log`;
const MAINTENANCE = `${BASE}/maintenance`;

// Kept when switching tabs; each tab's own filters are not.
const SHARED_PARAMS = ["period", "from", "to"];

export default function PageSwitcher({
  maintenanceAircraft,
}: {
  maintenanceAircraft: MaintenanceAircraftOption[];
}) {
  const t = useTranslations("EngineHours.pages");
  const pathname = usePathname();

  const pages = [
    { href: BASE, label: t("fleet") },
    { href: `${BASE}/pilots`, label: t("pilots") },
    { href: DAILY_LOG, label: t("dailyLog") },
    { href: MAINTENANCE, label: t("maintenance") },
  ];
  const active = activeTab(pathname, pages);

  return (
    <PageTabs pages={pages} keepParams={SHARED_PARAMS}>
      {active === DAILY_LOG && <DailyLogSearch />}
      {active === MAINTENANCE && (
        <MaintenanceFilters aircraft={maintenanceAircraft} />
      )}
      <PeriodFilter />
    </PageTabs>
  );
}
