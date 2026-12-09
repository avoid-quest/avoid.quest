type DismissEventDetails = {
  readonly cancel?: () => void;
  readonly event?: Event;
  readonly reason?: string;
};

/**
 * Whether an outside pointer/click event landed inside a Sonner toast.
 * Toasts float above dialogs, sheets, and popovers, so pressing one (e.g. Undo)
 * must not dismiss the layer underneath.
 */
export function isToastInteraction(event: Event | undefined): boolean {
  return (
    event?.target instanceof Element &&
    event.target.closest("[data-sonner-toaster]") !== null
  );
}

export function shouldIgnoreToastDismiss(
  open: boolean,
  eventDetails?: DismissEventDetails
): boolean {
  if (
    !open &&
    eventDetails?.reason === "outside-press" &&
    isToastInteraction(eventDetails.event)
  ) {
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
