// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  LateSpinner,
} from "@avoid.quest/ui";
import { Suspense } from "react";
import type { RefObject } from "react";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";

const SettingsForm = lazyWithRetry(() =>
  import("./settings-form").then((module) => ({ default: module.SettingsForm }))
);

function isKeyboardReordering(): boolean {
  return (
    document.querySelector(
      "[aria-roledescription=sortable][aria-pressed=true]"
    ) !== null
  );
}

type SettingsDrawerProps = {
  defaultTab?: string;
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
};

export function SettingsDrawer({
  defaultTab,
  id,
  open,
  onOpenChange,
  triggerRef,
}: SettingsDrawerProps) {
  return (
    <Drawer
      onOpenChange={(nextOpen, eventDetails) => {
        // Escape during a keyboard reorder cancels the drag, not the drawer.
        if (
          !nextOpen &&
          eventDetails.reason === "escape-key" &&
          isKeyboardReordering()
        ) {
          eventDetails.cancel();
          return;
        }
        onOpenChange(nextOpen);
      }}
      open={open}
      showSwipeHandle
    >
      <DrawerContent
        className="h-(--settings-height) [@media(height<30rem)]:h-dvh [@media(height<30rem)]:max-h-(--settings-height-lying)"
        finalFocus={triggerRef}
        id={id}
        initialFocus
      >
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
          <DrawerHeader className="mb-2">
            <DrawerTitle>Settings</DrawerTitle>
            <DrawerDescription className="sr-only">
              Manage your radio stations and player settings.
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
            <LazyBoundary className="min-h-0 flex-1" label="settings">
              <Suspense
                fallback={
                  <div className="text-muted-foreground m-auto">
                    <LateSpinner className="size-5" />
                  </div>
                }
              >
                <SettingsForm defaultTab={defaultTab} />
              </Suspense>
            </LazyBoundary>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
