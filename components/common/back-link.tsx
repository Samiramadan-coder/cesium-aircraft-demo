import { ArrowLeft } from "lucide-react";
import { Link } from "@/i18n/navigation";

/** "← Back" above a details page; hidden when printing. */
export function BackLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 text-sm text-foreground-2 hover:text-foreground print:hidden"
    >
      <ArrowLeft className="size-4 rtl:rotate-180" />
      {children}
    </Link>
  );
}
