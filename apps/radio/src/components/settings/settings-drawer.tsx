// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  Skeleton,
} from "@avoid.quest/ui";
import { Suspense } from "react";
import type { RefObject } from "react";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import { shouldIgnoreToastDismiss } from "@/lib/toast-layer";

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
        if (!nextOpen) {
          // Escape during a keyboard reorder cancels the drag, not the drawer.
          if (eventDetails.reason === "escape-key" && isKeyboardReordering()) {
            eventDetails.cancel();
            return;
          }
          if (shouldIgnoreToastDismiss(nextOpen, eventDetails)) {
            return;
          }
        }
        onOpenChange(nextOpen);
      }}
      open={open}
      showSwipeHandle
    >
      <DrawerContent
        className="h-[75dvh]"
        finalFocus={triggerRef}
        id={id}
        initialFocus
      >
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
          <DrawerHeader className="pb-2">
            <DrawerTitle>Settings</DrawerTitle>
            <DrawerDescription className="sr-only">
              Manage your radio stations and player settings.
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
            <LazyBoundary className="min-h-0 flex-1" label="settings">
              <Suspense
                fallback={<Skeleton className="min-h-0 w-full flex-1" />}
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
