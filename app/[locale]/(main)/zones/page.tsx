import { Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { SearchParams } from "nuqs/server";
import { getAerodrome, getTrackingSettings, getZones } from "@/lib/data/zones";
import { navPageMetadata } from "@/lib/page-metadata";
import { loadZonesSearchParams } from "@/lib/search-params/zones";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/auth/permissions-provider";
import AerodromeCard from "@/components/zones/aerodrome-card";
import DataPreview from "@/components/zones/data-preview";
import Filters from "@/components/zones/filters";
import TrackingSettings from "@/components/zones/tracking-settings";
import ZoneForm from "@/components/zones/zone-form";

export const generateMetadata = navPageMetadata("zones");

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { search, active } = await loadZonesSearchParams(searchParams);
  const filtered = Boolean(search) || active != null;

  const [zones, settings, aerodrome, t] = await Promise.all([
    getZones(search, active),
    getTrackingSettings(),
    getAerodrome(),
    getTranslations("Zones"),
  ]);

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Filters />

        <Can permission="manageOperations">
          <ZoneForm
            trigger={
              <Button type="button" size="lg">
                <Plus />
                {t("addZone")}
              </Button>
            }
          />
        </Can>
      </div>

      <DataPreview zones={zones} filtered={filtered} />

      <TrackingSettings settings={settings} />

      <AerodromeCard aerodrome={aerodrome} />
    </div>
  );
}
