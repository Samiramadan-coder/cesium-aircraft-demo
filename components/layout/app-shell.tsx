"use client";

import { useState } from "react";
import type { CurrentUser } from "@/types/user";
import type { AirportWeather } from "@/types/weather";
import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";

export function AppShell({
  user,
  weather,
  children,
}: {
  user: CurrentUser;
  /** Null when the weather provider is unavailable. */
  weather: AirportWeather | null;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex h-svh overflow-hidden bg-background text-foreground">
      <AppSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          user={user}
          weather={weather}
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
        />

        {/* In RTL the browser puts a scroll container's scrollbar on the left.
            Keep it on the right: the container is LTR, its content RTL. */}
        <main className="relative min-h-0 flex-1 overflow-y-auto rtl:[direction:ltr] rtl:*:[direction:rtl]">
          {children}
        </main>
      </div>
    </div>
  );
}
