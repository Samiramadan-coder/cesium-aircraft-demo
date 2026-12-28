"use client";

import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type PageTab = { href: string; label: string };

/**
 * The href of the tab for `pathname`: the longest sub-page it starts with,
 * else the first tab (the section's index page).
 */
export function activeTab(
  pathname: string,
  pages: readonly { href: string }[],
) {
  const [index, ...rest] = pages;
  return (
    rest.find((page) => pathname.startsWith(page.href))?.href ?? index.href
  );
}

/**
 * Tabs that switch between the pages of a section, with `children` (the
 * page's filters) on the other side. `keepParams` carries those query
 * params over when switching; every other filter is per page.
 */
export function PageTabs({
  pages,
  keepParams = [],
  children,
}: {
  pages: readonly PageTab[];
  keepParams?: readonly string[];
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  function open(href: string) {
    const kept = new URLSearchParams();
    for (const key of keepParams) {
      const value = searchParams.get(key);
      if (value) kept.set(key, value);
    }
    const query = kept.toString();
    router.push(query ? `${href}?${query}` : href);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Tabs
        value={activeTab(pathname, pages)}
        onValueChange={(href) => open(href as string)}
      >
        <TabsList className="bg-card ring-1 ring-border">
          {pages.map((page) => (
            <TabsTrigger
              key={page.href}
              value={page.href}
              className="px-2.5 text-muted hover:text-foreground data-active:bg-card-2 data-active:text-foreground"
            >
              {page.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {children && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}
    </div>
  );
}
