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
  import("./settings-form").catch(() => undefined);
  return import("./settings-drawer");
}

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

function BackCancels({ onBack }: { onBack: () => void }) {
  useCloseOnBack(true, onBack);
  return null;
}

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
      {hasOpened ? (
        <LazyBoundary
          className="min-h-0"
          renderFrame={(failed) =>
            isOpen ? (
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
