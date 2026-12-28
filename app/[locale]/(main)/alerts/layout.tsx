import { getAlertKpis } from "@/lib/data/alerts";
import Kpis from "@/components/alerts/kpis";
import { getTranslations } from "next-intl/server";
import { PageTabs } from "@/components/common/page-tabs";

/** KPIs and tabs, shared by the alert feed and the alert rules. */
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [kpis, t] = await Promise.all([
    getAlertKpis(),
    getTranslations("Alerts.pages"),
  ]);
  const pages = [
    { href: "/alerts", label: t("feed") },
    { href: "/alerts/rules", label: t("rules") },
  ];

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <Kpis kpis={kpis} />

      <PageTabs pages={pages} />

      {children}
    </div>
  );
}
