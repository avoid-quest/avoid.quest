// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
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
    <Sheet
      onOpenChange={(nextOpen, eventDetails) => {
        if (!nextOpen) {
          // Escape during a keyboard reorder cancels the drag, not the sheet.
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
    >
      <SheetContent
        finalFocus={triggerRef}
        id={id}
        showCloseButton={false}
        side="bottom"
      >
        <div className="mx-auto w-full max-w-6xl">
          <SheetHeader className="pb-2">
            <SheetTitle>Settings</SheetTitle>
            <SheetDescription className="sr-only">
              Manage your radio stations and player settings.
            </SheetDescription>
          </SheetHeader>
          <div className="px-3 pb-3 sm:px-4 sm:pb-4">
            <LazyBoundary className="h-[70vh]" label="settings">
              <Suspense fallback={<Skeleton className="h-[70vh] w-full" />}>
                <SettingsForm defaultTab={defaultTab} />
              </Suspense>
            </LazyBoundary>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
