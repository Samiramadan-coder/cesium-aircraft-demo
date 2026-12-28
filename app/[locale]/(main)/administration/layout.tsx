import { getTranslations } from "next-intl/server";
import { PageTabs } from "@/components/common/page-tabs";
import AccessDenied from "@/components/auth/access-denied";
import { hasPermission } from "@/lib/auth/current-user";

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Staff and alert recipients are for user managers only; the sidebar
  // hides the link, this covers typed URLs and bookmarks
  if (!(await hasPermission("manageUsers"))) return <AccessDenied />;

  const t = await getTranslations("Administration.pages");
  const pages = [
    { href: "/administration", label: t("staff") },
    { href: "/administration/alert-recipients", label: t("alertRecipients") },
  ];

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <PageTabs pages={pages} />
      {children}
    </div>
  );
}
