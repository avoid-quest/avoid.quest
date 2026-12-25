import { InstallPrompt, missingFilesScript } from "@avoid.quest/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { HeadContent, ScriptOnce, Scripts } from "@tanstack/react-router";
import { Suspense, useEffect, useState } from "react";

import { ClientOnly } from "@/components/client-only";
import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import { SWRegister } from "@/components/pwa/sw-register";
import { FirstScreen } from "@/components/radio/first-screen";
import { SongAnnouncement } from "@/components/radio/song-line";
import { Header } from "@/components/theme/header";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { useIsFirstScreenUp } from "@/lib/first-screen";
import { loadTheRest } from "@/lib/later";
import { loadModeRequests } from "@/lib/mode-lifecycle-boot";
import { createRootQueryClient } from "@/lib/root/root-query-client";

import { Messages } from "./messages";

const RootClientEffects = lazyWithRetry(() =>
  import("./root-client-effects").then((module) => ({
    default: module.RootClientEffects,
  }))
);
// Headless: a failed load is reported, and MIDI control stays off.
const hideFailedEffects = () => null;

/** What starts once the app has taken over from the first screen. */
function AfterOpening() {
  const isOpening = useIsFirstScreenUp();
  useEffect(() => {
    if (!isOpening) {
      loadTheRest();
    }
  }, [isOpening]);
  return null;
}

export function RootShell({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(createRootQueryClient);

  useEffect(() => {
    const handlePageHide = () => {
      loadModeRequests().then((modeLifecycleRequests) =>
        modeLifecycleRequests.resetPageLifecycleState()
      );
    };

    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ScriptOnce>{missingFilesScript}</ScriptOnce>
        <HeadContent />
        <script
          data-do-not-track="true"
          data-domains="radio.avoid.quest"
          data-exclude-hash="true"
          data-exclude-search="true"
          data-host-url="/u"
          data-website-id="3c1fb87b-fc98-4b89-b359-59f386c01ad3"
          defer
          src="/u/script.js"
        />
      </head>
      <body className="bg-background min-h-dvh antialiased">
        <AfterOpening />
        <ClientOnly>
          <LazyBoundary frame={hideFailedEffects} label="MIDI controls">
            <Suspense fallback={null}>
              <RootClientEffects />
            </Suspense>
          </LazyBoundary>
        </ClientOnly>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            disableTransitionOnChange
            enableSystem
          >
            <SWRegister />
            <InstallPrompt appName="Radio" />
            <div className="relative flex h-dvh flex-col">
              <Header />
              <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden pt-12">
                <FirstScreen>{children}</FirstScreen>
              </main>
              <Messages />
              <SongAnnouncement />
            </div>
          </ThemeProvider>
        </QueryClientProvider>
        <Scripts />
      </body>
    </html>
  );
}
