// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import {
  Button,
  LateSpinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useCloseOnBack,
} from "@avoid.quest/ui";
import { useRender } from "@base-ui/react/use-render";
import { Settings2Icon } from "lucide-react";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import type { MouseEvent, ReactElement } from "react";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";

function preloadSettingsDrawer() {
  // What the drawer shows, which would come only after it. The drawer says when that fails.
  import("./settings-form").catch(() => undefined);
  return import("./settings-drawer");
}

/** `load` is an argument for tests, as a chunk can fail or take its time. */
export const lazySettingsDrawer = (load = preloadSettingsDrawer) =>
  lazyWithRetry(() =>
    load().then((module) => ({ default: module.SettingsDrawer }))
  );

const SettingsDrawer = lazySettingsDrawer();

function prefetchSettingsDrawerOnIntent() {
  preloadSettingsDrawer().catch(() => undefined);
}

type SettingsButtonProps = {
  defaultTab?: string;
  className?: string;
  /** Custom trigger instead of the gear icon. */
  trigger?: ReactElement;
  Drawer?: typeof SettingsDrawer;
};

function CustomSettingsTrigger({
  trigger,
  props,
  triggerRef,
}: {
  trigger: ReactElement;
  props: Record<string, unknown>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}) {
  return useRender({
    defaultTagName: "button",
    props,
    ref: triggerRef,
    render: trigger,
  });
}

/**
 * Lets Back take the request back while the drawer loads, and when it can't.
 * Then the drawer takes this place, and closes on Back by itself.
 */
function BackCancels({ onBack }: { onBack: () => void }) {
  useCloseOnBack(true, onBack);
  return null;
}

/** Stands in for the drawer while it loads, which only React's `fallback` knows, and tells the button. */
function DrawerLoading({
  onBack,
  onLoadingChange,
}: {
  onBack: () => void;
  onLoadingChange: (isLoading: boolean) => void;
}) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the button, which lies outside the Suspense that waits for the drawer
  useEffect(() => {
    onLoadingChange(true);
    return () => onLoadingChange(false);
  }, [onLoadingChange]);
  return <BackCancels onBack={onBack} />;
}

export function SettingsButton({
  defaultTab,
  className,
  trigger,
  Drawer = SettingsDrawer,
}: SettingsButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const drawerId = useId();

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the Escape key, which nothing handles until the drawer chunk arrives: it dismisses a pending open or a load failure
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const cancelPendingOpen = (event: KeyboardEvent) => {
      // A mounted drawer prevents the default when it handles Escape itself,
      // including while a keyboard reorder keeps it open.
      if (event.key === "Escape" && !event.defaultPrevented) {
        const focusInFailure =
          failureRef.current?.contains(document.activeElement) ?? false;
        setIsOpen(false);
        if (focusInFailure) {
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("keydown", cancelPendingOpen);
    return () => document.removeEventListener("keydown", cancelPendingOpen);
  }, [isOpen]);

  const icon = <Settings2Icon className="size-3.5" />;
  const sharedTriggerProps = {
    "aria-busy": isLoading || undefined,
    "aria-controls": hasOpened ? drawerId : undefined,
    "aria-expanded": isOpen,
    "aria-haspopup": "dialog" as const,
    "data-state": isOpen ? "open" : "closed",
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.defaultPrevented) {
        return;
      }
      setHasOpened(true);
      // A second activation before the drawer arrives cancels the request.
      setIsOpen((open) => !open);
    },
    onFocus: prefetchSettingsDrawerOnIntent,
    onPointerEnter: prefetchSettingsDrawerOnIntent,
  };

  return (
    <>
      {trigger ? (
        <CustomSettingsTrigger
          props={sharedTriggerProps}
          trigger={trigger}
          triggerRef={triggerRef}
        />
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label="Open settings"
                className={className}
                ref={triggerRef}
                size="icon-sm"
                type="button"
                variant="ghost"
                {...sharedTriggerProps}
              />
            }
          >
            {isLoading ? (
              <LateSpinner className="size-3.5">{icon}</LateSpinner>
            ) : (
              icon
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            Settings
          </TooltipContent>
        </Tooltip>
      )}
      {/* Keep the trigger stable while loading, and the container mounted after
          first use. The open request survives a click before the chunk arrives. */}
      {hasOpened ? (
        <LazyBoundary
          className="min-h-0"
          renderFrame={(failed) =>
            isOpen ? (
              // The drawer chunk is what failed, so the notice stays inline.
              <div
                className="bg-popover text-popover-foreground fixed inset-x-3 bottom-3 z-50 mx-auto max-w-sm rounded-lg border pb-3 shadow-lg"
                ref={failureRef}
              >
                <BackCancels onBack={() => setIsOpen(false)} />
                {failed}
                <div className="flex justify-center">
                  <Button
                    onClick={() => {
                      setIsOpen(false);
                      // The drawer never mounted, so its close handler can't
                      // return focus to the trigger.
                      triggerRef.current?.focus();
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Close
                  </Button>
                </div>
              </div>
            ) : null
          }
          label="settings"
        >
          <Suspense
            fallback={
              isOpen ? (
                <DrawerLoading
                  onBack={() => setIsOpen(false)}
                  onLoadingChange={setIsLoading}
                />
              ) : null
            }
          >
            <Drawer
              defaultTab={defaultTab}
              id={drawerId}
              onOpenChange={setIsOpen}
              open={isOpen}
              triggerRef={triggerRef}
            />
          </Suspense>
        </LazyBoundary>
      ) : null}
    </>
  );
}
