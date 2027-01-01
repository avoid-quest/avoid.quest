/** biome-ignore-all lint/performance/noJsxPropsBind: Test harnesses record component interactions. */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { installSettingsTestDom } from "./settings-test-dom";

installSettingsTestDom();
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({
    addEventListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
  }),
});
// Focus returns to the trigger, which opens its tooltip and measures it.
Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: class {
    disconnect() {
      // JSDOM does not perform layout.
    }
    observe() {
      // JSDOM does not perform layout.
    }
    unobserve() {
      // JSDOM does not perform layout.
    }
  },
});
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { lazySettingsDrawer, SettingsButton } =
  await import("./settings-button");
// The test clock doesn't wait for a real import.
await Promise.all([import("./settings-drawer"), import("./settings-form")]);

const { initializeSettings } = await import("@/lib/collections/settings");

beforeEach(async () => {
  await initializeSettings();
  jest.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  // What was open leaves the history a moment later. The next test starts after that.
  await act(() => jest.advanceTimersByTimeAsync(40));
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

/** What is open has its step in the history, which kit marks there. */
const stepTaken = () =>
  expect(window.history.state).toMatchObject({ "avoid-quest:open": 1 });

const renderOffline = () =>
  render(
    <SettingsButton
      Drawer={lazySettingsDrawer(() =>
        Promise.reject(
          new TypeError("Failed to fetch dynamically imported module")
        )
      )}
    />
  );

describe("a drawer that can't load", () => {
  let log: ReturnType<typeof spyOn<Console, "error">>;
  beforeEach(() => {
    // React tells of every error that a boundary catches.
    log = spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  test("Back closes the notice of a failed drawer load", async () => {
    const view = renderOffline();
    const trigger = view.getByRole("button", { name: "Open settings" });
    fireEvent.click(trigger, { detail: 0 });
    await view.findByRole("button", { name: "Close" });
    // The notice takes over the step of the pending open, two timers later. Only these say when.
    await act(() => jest.advanceTimersByTimeAsync(2));
    await waitFor(stepTaken);
    window.history.back();
    await waitFor(() =>
      expect(trigger.getAttribute("aria-expanded")).toBe("false")
    );
    expect(view.queryByRole("button", { name: "Close" })).toBeNull();
  });

  test("closing a failed drawer load returns focus to the trigger", async () => {
    const view = renderOffline();
    const trigger = view.getByRole("button", { name: "Open settings" });
    fireEvent.click(trigger, { detail: 0 });
    const close = await view.findByRole("button", { name: "Close" });
    expect(view.getByRole("alert").textContent).toBe("Couldn't load settings.");
    close.focus();
    fireEvent.click(close);
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Close" })).toBeNull()
    );
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  test("Escape on a failed drawer load returns focus to the trigger", async () => {
    const view = renderOffline();
    const trigger = view.getByRole("button", { name: "Open settings" });
    fireEvent.click(trigger, { detail: 0 });
    const retry = await view.findByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.keyDown(retry, { key: "Escape" });
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Close" })).toBeNull()
    );
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("a drawer that takes its time", () => {
  let chunk: PromiseWithResolvers<typeof import("./settings-drawer")>;
  /** Nothing else handles Escape or clicks until `chunk` arrives. */
  const renderPending = () => {
    chunk = Promise.withResolvers();
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsButton Drawer={lazySettingsDrawer(() => chunk.promise)} />
      </QueryClientProvider>
    );
  };

  test("Back cancels a pending open", async () => {
    const view = renderPending();
    const trigger = view.getByRole("button", { name: "Open settings" });
    fireEvent.click(trigger, { detail: 0 });
    await waitFor(stepTaken);
    window.history.back();
    await waitFor(() =>
      expect(trigger.getAttribute("aria-expanded")).toBe("false")
    );
  });

  test("a pending open turns the gear into a spinner after a moment", async () => {
    const view = renderPending();
    const trigger = view.getByRole("button", { name: "Open settings" });
    const spinner = () => trigger.querySelector('[data-slot="spinner"]');
    fireEvent.click(trigger, { detail: 0 });
    expect(trigger.getAttribute("aria-busy")).toBe("true");
    expect(spinner()).toBeNull();
    await waitFor(() => expect(spinner()).not.toBeNull());
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(spinner()).toBeNull();
    expect(trigger.hasAttribute("aria-busy")).toBe(false);
  });

  test("Escape or a second activation cancels a pending open", async () => {
    const view = renderPending();
    const trigger = view.getByRole("button", { name: "Open settings" });

    fireEvent.click(trigger, { detail: 0 });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger, { detail: 0 });
    fireEvent.click(trigger, { detail: 0 });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      chunk.resolve(await import("./settings-drawer"));
      await chunk.promise;
    });
    expect(view.queryByRole("dialog")).toBeNull();

    fireEvent.click(trigger, { detail: 0 });
    expect(await view.findByRole("dialog", { name: "Settings" })).toBeDefined();
  });
});

const renderButton = (button: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      {button}
    </QueryClientProvider>
  );

describe("the settings themselves", () => {
  test("a cold click survives lazy loading, keeps the trigger stable and restores focus on Escape", async () => {
    const view = renderButton(<SettingsButton />);
    const trigger = view.getByRole("button", { name: "Open settings" });
    expect(view.queryByRole("dialog")).toBeNull();
    // Click without focus/hover prefetch, as with programmatic activation.
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const drawer = await view.findByRole("dialog", { name: "Settings" });
    expect(
      view.getByRole("button", { hidden: true, name: "Open settings" })
    ).toBe(trigger);
    expect(trigger.getAttribute("aria-controls")).toBe(drawer.id);
    await waitFor(() =>
      expect(drawer.contains(document.activeElement)).toBe(true)
    );
    fireEvent.keyDown(document.activeElement ?? drawer, { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // Native keyboard activation dispatches a click with detail 0. JSDOM does
    // not synthesize this default action from keydown/keyup.
    fireEvent.click(trigger, { detail: 0 });
    const reopened = await view.findByRole("dialog", { name: "Settings" });
    await waitFor(() =>
      expect(reopened.contains(document.activeElement)).toBe(true)
    );
  });

  test("pointer and focus intent do not open settings; custom triggers retain their default tab", async () => {
    const view = renderButton(
      <SettingsButton
        defaultTab="audio"
        trigger={<button type="button">Change outputs</button>}
      />
    );
    const trigger = view.getByRole("button", { name: "Change outputs" });
    fireEvent.pointerEnter(trigger);
    await act(async () => {
      trigger.focus();
      await Promise.resolve();
    });
    expect(view.queryByRole("dialog")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger, { detail: 0 });
    const tab = await view.findByRole("tab", { name: "Playback" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    const drawer = view.getByRole("dialog", { name: "Settings" });
    await waitFor(() =>
      expect(drawer.contains(document.activeElement)).toBe(true)
    );
    fireEvent.keyDown(document.activeElement ?? drawer, { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
