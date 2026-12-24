/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
/**
 * Wraps any controllable UI element with MIDI learn context menu and badge.
 *
 * Right-click to learn/re-learn, edit transform, or clear mapping.
 * Shows a badge when a MIDI mapping exists.
 */

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useCloseOnBack,
} from "@avoid.quest/ui";
import { useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent } from "react";

import { DEFAULT_TRANSFORM, getMidiControl } from "@/lib/midi";
import type { MidiTargetId } from "@/lib/midi";
import { ignoreToastDismiss } from "@/lib/toast-layer";

import { MidiBadge } from "./midi-badge";
import { MidiTransformEditor } from "./midi-transform-editor";

type MidiControlWrapperProps = {
  targetId: MidiTargetId;
  /** A knob or fader shows `ghostValue`: where its MIDI knob stands that hasn't met the value. */
  children: React.ReactNode | ((ghostValue?: number) => React.ReactNode);
};

export function MidiControlWrapper({
  targetId,
  children,
}: MidiControlWrapperProps) {
  const control = getMidiControl();
  const {
    ghostValue,
    mapping,
    isLearning: isThisLearning,
  } = useSyncExternalStore(
    (listener) => control.subscribeTarget(targetId, listener),
    () => control.getTargetSnapshot(targetId),
    () => control.getTargetSnapshot(targetId)
  );
  const hasMidi = !!mapping;
  const [transformOpen, setTransformOpen] = useState(false);
  useCloseOnBack(transformOpen, () => setTransformOpen(false));
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const openingDialogRef = useRef<boolean>(false);
  function rememberControl(event: MouseEvent<HTMLDivElement>) {
    const wrapper = event.currentTarget;
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            'button, input, select, textarea, [tabindex], [role="slider"]'
          )
        : null;
    const active = document.activeElement;
    if (target && wrapper.contains(target)) {
      returnFocusRef.current = target;
    } else if (active instanceof HTMLElement && wrapper.contains(active)) {
      returnFocusRef.current = active;
    } else {
      returnFocusRef.current =
        wrapper.querySelector<HTMLElement>(
          'button, input, select, textarea, [tabindex], [role="slider"]'
        ) ?? wrapper;
    }
  }
  function openTransform() {
    openingDialogRef.current = true;
    setTransformOpen(true);
  }
  function resolveMenuFinalFocus() {
    if (openingDialogRef.current) {
      openingDialogRef.current = false;
      return false;
    }
    return true;
  }
  function stopLearning() {
    control.change({ type: "stop-learn" });
  }

  function startLearning() {
    control.change({ targetId, type: "start-learn" });
  }

  function removeMapping() {
    control.change({ targetId, type: "remove-mapping" });
  }

  return (
    <Dialog
      onOpenChange={ignoreToastDismiss(setTransformOpen)}
      open={transformOpen}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              className="relative"
              data-midi-target={targetId}
              onContextMenuCapture={rememberControl}
              tabIndex={-1}
            />
          }
        >
          {hasMidi && <MidiBadge />}
          {!!isThisLearning && (
            <span className="border-primary pointer-events-none absolute inset-0 z-10 animate-pulse rounded border-2 border-dashed" />
          )}
          {typeof children === "function" ? children(ghostValue) : children}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52" finalFocus={resolveMenuFinalFocus}>
          {isThisLearning ? (
            <ContextMenuItem onClick={stopLearning}>
              Cancel learn
            </ContextMenuItem>
          ) : (
            <ContextMenuItem onClick={startLearning}>
              {hasMidi ? "Re-learn MIDI control" : "Learn MIDI control"}
            </ContextMenuItem>
          )}

          {hasMidi && (
            <>
              <ContextMenuItem onClick={openTransform}>
                Edit transform
              </ContextMenuItem>

              <ContextMenuSeparator />

              <ContextMenuItem
                className="text-destructive focus:text-destructive"
                onClick={removeMapping}
              >
                Clear mapping
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      <DialogContent className="sm:max-w-sm" finalFocus={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>Edit MIDI transform</DialogTitle>
          <DialogDescription>
            Adjust the direction, range and response curve for this control.
          </DialogDescription>
        </DialogHeader>
        {mapping ? (
          <MidiTransformEditor
            targetId={targetId}
            transform={{ ...DEFAULT_TRANSFORM, ...mapping.transform }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
