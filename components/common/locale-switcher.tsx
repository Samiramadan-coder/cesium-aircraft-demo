"use client";

import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { savePreferences } from "@/lib/actions/auth";
import { cn } from "@/lib/utils";

/**
 * The locale after the current one, and a function that switches to it.
 * With `persist` (signed in only) the choice is also saved on the backend,
 * which writes alert titles and pushed notifications in that language.
 */
export function useLocaleToggle({ persist = false } = {}) {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const { locales } = routing;
  const next = locales[(locales.indexOf(locale) + 1) % locales.length];

  return {
    next,
    switchLocale: async () => {
      if (persist) {
        // The page still switches if saving fails
        const result = await savePreferences({ locale: next });
        if (!result.ok) console.error("[locale] Not saved", result.message);
      }
      router.replace(pathname, { locale: next });
    },
  };
}

/**
 * Button labelled with the other language's name, keeping the current page.
 * `iconOnly` shows just the icon, with the name as tooltip and label.
 * `persist` saves the choice to the user's preferences (signed-in pages).
 */
export function LocaleSwitcher({
  className,
  iconOnly = false,
  persist = false,
}: {
  className?: string;
  iconOnly?: boolean;
  persist?: boolean;
}) {
  const t = useTranslations("LocaleSwitcher");
  const { next, switchLocale } = useLocaleToggle({ persist });

  if (iconOnly) {
    const label = t(`locales.${next}`);
    return (
      <Button
        variant="ghost"
        size="icon-lg"
        lang={next}
        title={`${t("hint")} · ${label}`}
        aria-label={label}
        className={cn("text-foreground-2 hover:text-foreground", className)}
        onClick={switchLocale}
      >
        <Languages className="size-5" />
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      lang={next}
      title={t("hint")}
      className={cn("text-foreground-2 hover:text-foreground", className)}
      onClick={switchLocale}
    >
      <Languages data-icon="inline-start" />
      {t(`locales.${next}`)}
    </Button>
  );
}
