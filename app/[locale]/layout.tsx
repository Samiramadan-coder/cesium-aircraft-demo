import "../globals.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDirection, routing } from "@/i18n/routing";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { getTranslations } from "next-intl/server";
import {
  Big_Shoulders,
  Geist_Mono,
  Hanken_Grotesk,
  Noto_Sans_Arabic,
} from "next/font/google";

// Brand fonts: Big Shoulders for display headings, Hanken Grotesk for text.
const bigShoulders = Big_Shoulders({
  subsets: ["latin"],
});

const hankenGrotesk = Hanken_Grotesk({
  subsets: ["latin"],
});

// Tabular flight data (altitude, coordinates, ...).
const geistMono = Geist_Mono({
  subsets: ["latin"],
});

// The brand fonts have no Arabic glyphs; this is the fallback for Arabic text.
const notoSansArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  preload: false,
});

/**
 * A font stack with Noto Sans Arabic right after `font` itself, before the
 * size-adjusted fallback next/font adds for it. That fallback is local Arial,
 * which has Arabic letters: after it, Arabic text came out in Arial, not in
 * Noto Sans Arabic. (Turbopack ignores `adjustFontFallback: false`.)
 */
function withArabic(font: { style: { fontFamily: string } }) {
  const [primary, ...fallbacks] = font.style.fontFamily.split(/,\s*/);
  const [arabic, ...arabicFallbacks] =
    notoSansArabic.style.fontFamily.split(/,\s*/);
  return [primary, arabic, ...fallbacks, ...arabicFallbacks].join(", ");
}

const fontStacks = {
  "--font-stack-display": withArabic(bigShoulders),
  "--font-stack-text": withArabic(hankenGrotesk),
  "--font-stack-mono": withArabic(geistMono),
} as React.CSSProperties;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "Metadata" });
  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function LocaleLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  return (
    <html
      lang={locale}
      dir={getDirection(locale)}
      className="h-full antialiased"
      style={fontStacks}
    >
      <body className="min-h-full flex flex-col">
        <NuqsAdapter>
          <NextIntlClientProvider>{children}</NextIntlClientProvider>
        </NuqsAdapter>
      </body>
    </html>
  );
}
