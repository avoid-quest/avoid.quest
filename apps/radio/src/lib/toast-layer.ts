type DismissEventDetails = {
  readonly cancel?: () => void;
  readonly event?: Event;
  readonly reason?: string;
};

/**
 * Whether a layer would close because somebody pressed a Sonner toast, or the focus went there.
 * Toasts float above dialogs, sheets, and popovers, so pressing one (e.g. Undo)
 * must not dismiss the layer underneath.
 */
function isToastInteraction({ event, reason }: DismissEventDetails): boolean {
  const target =
    reason === "focus-out" && event && "relatedTarget" in event
      ? event.relatedTarget
      : event?.target;
  return (
    (reason === "outside-press" || reason === "focus-out") &&
    target instanceof Element &&
    target.closest("[data-sonner-toaster]") !== null
  );
}

export function shouldIgnoreToastDismiss(
  open: boolean,
  eventDetails?: DismissEventDetails
): boolean {
  if (!open && eventDetails && isToastInteraction(eventDetails)) {
    eventDetails.cancel?.();
    return true;
  }
  return false;
}

/**
 * Wraps a Base UI `onOpenChange` handler so outside clicks on a Sonner toast
 * cancel the dismissal instead of closing the Dialog, Sheet, or Popover.
 */
export function ignoreToastDismiss(
  onOpenChange: ((open: boolean) => void) | undefined
): (open: boolean, eventDetails?: DismissEventDetails) => void {
  return (open, eventDetails) => {
    if (shouldIgnoreToastDismiss(open, eventDetails)) {
      return;
    }
    onOpenChange?.(open);
  };
}
