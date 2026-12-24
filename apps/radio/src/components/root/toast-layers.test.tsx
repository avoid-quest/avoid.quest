/** biome-ignore-all lint/performance/noJsxPropsBind: Test harnesses record component interactions. */
import { expect, mock, test } from "bun:test";

import { installSettingsTestDom } from "../settings/settings-test-dom";

const scenario = process.env.AVOID_QUEST_TOAST_LAYER_TEST;

if (scenario) {
  installSettingsTestDom();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      addEventListener: () => undefined,
      addListener: () => undefined,
      matches: scenario === "phone",
      removeEventListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
  window.scrollTo = () => undefined;
  // Toasts capture the pointer to track swipes; JSDOM has no pointer capture.
  Element.prototype.setPointerCapture = () => undefined;
  const { act, cleanup, fireEvent, render, waitFor } =
    await import("@testing-library/react");
  const { toast } = await import("sonner");
  const { Messages } = await import("./messages");
  const {
    Dialog,
    DialogContent,
    DialogTitle,
    Drawer,
    DrawerContent,
    DrawerTitle,
    Popover,
    PopoverContent,
    PopoverTrigger,
  } = await import("@avoid.quest/ui");
  const { ignoreToastDismiss, shouldIgnoreToastDismiss } =
    await import("@/lib/toast-layer");

  const layers = {
    dialog: (onOpenChange: (open: boolean) => void) => (
      <Dialog onOpenChange={ignoreToastDismiss(onOpenChange)} open={true}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Layer</DialogTitle>
        </DialogContent>
      </Dialog>
    ),
    drawer: (onOpenChange: (open: boolean) => void) => (
      <Drawer onOpenChange={ignoreToastDismiss(onOpenChange)} open={true}>
        <DrawerContent aria-describedby={undefined}>
          <DrawerTitle>Layer</DrawerTitle>
        </DrawerContent>
      </Drawer>
    ),
    phone: (onOpenChange: (open: boolean) => void) =>
      layers.dialog(onOpenChange),
    popover: (onOpenChange: (open: boolean) => void) => (
      <Popover onOpenChange={ignoreToastDismiss(onOpenChange)} open={true}>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Layer</PopoverContent>
      </Popover>
    ),
  };

  test(`a toast action works while a ${scenario} is open, and real outside presses still dismiss it`, async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    const undo = mock(() => undefined);
    const view = render(
      <>
        {layers[scenario as keyof typeof layers](onOpenChange)}
        <Messages />
      </>
    );
    try {
      await view.findByText("Layer");
      act(() => {
        toast.success('Hid "Sygma Radio"', {
          action: { label: "Undo", onClick: undo },
        });
      });
      const action = await view.findByRole("button", { name: "Undo" });
      // Modal layers disable pointer events on <body>; the toaster opts back in.
      const toaster = action.closest<HTMLElement>("[data-sonner-toaster]");
      expect(toaster?.classList.contains("pointer-events-auto")).toBe(true);
      expect(toaster?.dataset.yPosition).toBe(
        scenario === "phone" ? "top" : "bottom"
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      fireEvent.pointerDown(action);
      fireEvent.focus(action);
      fireEvent.click(action);
      expect(undo).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
      // A browser says it as focus that leaves the layer, which JSDOM doesn't.
      const leavesFor = (relatedTarget: Element) =>
        shouldIgnoreToastDismiss(false, {
          event: new window.FocusEvent("focusout", { relatedTarget }),
          reason: "focus-out",
        });
      expect(leavesFor(action)).toBe(true);
      expect(leavesFor(document.body)).toBe(false);

      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      await waitFor(() =>
        expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false)
      );
    } finally {
      cleanup();
    }
  });
} else {
  test.each(["dialog", "drawer", "phone", "popover"])(
    "toast actions stay usable over a %s",
    async (layer) => {
      const child = Bun.spawn([process.execPath, "test", import.meta.path], {
        env: { ...process.env, AVOID_QUEST_TOAST_LAYER_TEST: layer },
        stderr: "pipe",
        stdout: "pipe",
        timeout: 10_000,
      });
      const [stderr, exitCode] = await Promise.all([
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect({ errors: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
        errors: "",
        exitCode: 0,
      });
    }
  );
}
