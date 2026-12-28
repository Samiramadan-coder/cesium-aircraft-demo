import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import StatusCard from "@/components/common/status-card";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/** A URL that matches no page. */
export default function NotFound() {
  const t = useTranslations("Common.notFound");

  return (
    <div className="p-4 sm:p-6">
      <StatusCard
        icon={SearchX}
        tone="muted"
        title={t("title")}
        description={<p>{t("description")}</p>}
      >
        <Link href="/" className={buttonVariants({ size: "lg" })}>
          {t("home")}
        </Link>
      </StatusCard>
    </div>
  );
}
