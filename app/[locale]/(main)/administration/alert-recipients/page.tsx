import DataPreview from "@/components/administration/alert-recipients/data-preview";
import Header from "@/components/administration/alert-recipients/header";
import { api } from "@/lib/api/client";
import { navPageMetadata } from "@/lib/page-metadata";
import type { NotificationRecipient } from "@/types/notification-recipients";

export const generateMetadata = navPageMetadata("administration");

export default async function Page() {
  const recipients = await api.get<NotificationRecipient[]>(
    "/v1/notification-recipients",
  );

  return (
    <>
      <Header />

      <DataPreview recipients={recipients} />
    </>
  );
}
