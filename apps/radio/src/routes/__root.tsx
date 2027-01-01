/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { captureError } from "@avoid.quest/error";
import { Button } from "@avoid.quest/ui";
import { createRootRoute, Outlet } from "@tanstack/react-router";
import { Suspense, useState } from "react";

import appleIcon from "@/assets/favicon/apple-icon.png";
import favicon from "@/assets/favicon/favicon.ico";
import icon0 from "@/assets/favicon/icon0.svg";
import icon1 from "@/assets/favicon/icon1.png";
import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import { RadioLoadingSkeleton } from "@/components/radio/radio-loading-skeleton";
import { NotFoundView, RootErrorView } from "@/components/root/root-error-view";
import { RootShell } from "@/components/root/root-shell";
import type { SyncChanges } from "@/lib/collections/radios";

import "../styles/app.css";

const SyncDialog = lazyWithRetry(() =>
  import("@/components/settings/sync-dialog").then((module) => ({
    default: module.SyncDialog,
  }))
);

const importRootBootstrap = () => import("@/lib/root/root-bootstrap");

function RootPending() {
  return <RadioLoadingSkeleton phase="database" />;
}

export const Route = createRootRoute({
  component: RootContent,
  errorComponent: RootErrorView,
  head: () => ({
    links: [
      {
        href: "/manifest.json",
        rel: "manifest",
      },
      {
        href: favicon,
        rel: "icon",
        type: "image/x-icon",
      },
      {
        href: appleIcon,
        rel: "apple-touch-icon",
      },
      {
        href: icon0,
        rel: "icon",
        type: "image/svg+xml",
      },
      {
        href: icon1,
        rel: "icon",
        type: "image/png",
      },
    ],
    meta: [
      {
        charSet: "utf-8",
      },
      {
        content: "width=device-width, initial-scale=1",
        name: "viewport",
      },
      {
        title: "radio - avoid.quest",
      },
      {
        content: "Enhanced internet radio",
        name: "description",
      },
      {
        content: "radio.avoid.quest",
        name: "apple-mobile-web-app-title",
      },
      {
        content: "yes",
        name: "mobile-web-app-capable",
      },
      {
        content: "black",
        name: "apple-mobile-web-app-status-bar-style",
      },
      {
        content: "Radio - avoid.quest",
        name: "application-name",
      },
      {
        content: "#000000",
        name: "theme-color",
      },
      {
        content: "#000000",
        name: "msapplication-TileColor",
      },
    ],
  }),
  headers: () => ({
    "Cross-Origin-Embedder-Policy": "credentialless",
    // Required for SharedArrayBuffer support in AudioWorklet
    "Cross-Origin-Opener-Policy": "same-origin",
  }),
  loader: async ({ location }) => {
    const { initializeRootCollections, loadRootSyncChanges } =
      await import("@/lib/root/root-bootstrap");
    return loadRootSyncChanges(() =>
      initializeRootCollections(location.pathname === "/")
    );
  },
  notFoundComponent: NotFoundView,
  pendingComponent: RootPending,
  pendingMinMs: 0,
  pendingMs: 0,

  shellComponent: RootShell,
  ssr: false,
  // Read once: a Back that closes a dialog is no reason to read the stations again.
  staleTime: Number.POSITIVE_INFINITY,
});

function RootContent() {
  const initialSyncChanges = Route.useLoaderData();
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [syncChanges] = useState<SyncChanges | null>(initialSyncChanges);
  const [showSyncDialog, setShowSyncDialog] = useState(
    Boolean(initialSyncChanges)
  );

  const handleApplySyncChanges = async (changes: SyncChanges) => {
    try {
      const { applyRootSyncChanges } = await importRootBootstrap();
      await applyRootSyncChanges(changes);
    } catch (error) {
      captureError(error, {
        operation: "applyRadioSyncChanges",
        surface: "ui",
      });
      throw error;
    }
  };

  return (
    <>
      <Outlet />
      {syncChanges ? (
        <LazyBoundary
          className="min-h-0"
          renderFrame={(failed) =>
            showSyncDialog ? (
              // The dialog chunk is what failed, so the notice stays inline.
              <div className="bg-popover text-popover-foreground fixed inset-x-3 bottom-3 z-50 mx-auto max-w-sm rounded-lg border pb-3 shadow-lg">
                {failed}
                <div className="flex justify-center">
                  <Button
                    onClick={() => setShowSyncDialog(false)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Not now
                  </Button>
                </div>
              </div>
            ) : null
          }
          label="station updates"
        >
          <Suspense fallback={null}>
            <SyncDialog
              changes={syncChanges}
              onApply={handleApplySyncChanges}
              onOpenChange={setShowSyncDialog}
              open={showSyncDialog}
            />
          </Suspense>
        </LazyBoundary>
      ) : null}
    </>
  );
}
