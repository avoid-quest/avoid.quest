import { InstallPrompt, missingFilesScript } from "@avoid.quest/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { HeadContent, ScriptOnce, Scripts } from "@tanstack/react-router";
import { useEffect, useState } from "react";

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

/** What starts once the app has taken over from the first screen. */
function AfterOpening() {
  const isOpening = useIsFirstScreenUp();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the code that loads once the app has the page to itself
  useEffect(() => {
    if (!isOpening) {
      void loadTheRest();
    }
  }, [isOpening]);
  return null;
}

export function RootShell({ children }: { children: React.ReactNode }) {
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [queryClient] = useState(createRootQueryClient);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- somebody leaving the page, which pauses what plays, as the browser can bring it back
  useEffect(() => {
    const handlePageHide = () => {
      void loadModeRequests().then((modeLifecycleRequests) =>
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
