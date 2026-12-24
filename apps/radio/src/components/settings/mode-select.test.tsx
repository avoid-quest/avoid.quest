import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://radio.test",
});

for (const [key, value] of Object.entries({
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  window: dom.window,
})) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
  writable: true,
});

let storedMode: string | null = "node";

// Module mocks are process-wide in bun, so this keeps the shape the MIDI
// settings test mocks, plus the settings the toggle reads.
mock.module("@/lib/hooks/use-settings", () => ({
  // Node mode's Output device reads the main output from here.
  useAudioSettings: () => ({
    cueOutputId: null,
    delay: { cueDelayMs: 0, mainDelayMs: 0 },
    mainOutputId: "default",
  }),
  usePlayerMode: () => "single",
  useSettings: () => ({
    data: storedMode
      ? {
          id: "app-settings",
          player: { mode: storedMode, restoreStateOnLoad: true },
        }
      : undefined,
    isReady: true,
    status: "ready",
  }),
}));

let ModeSelect: (typeof import("./mode-select"))["ModeSelect"];

beforeAll(async () => {
  ({ ModeSelect } = await import("./mode-select"));
});

afterEach(() => {
  cleanup();
  storedMode = "node";
});

test("offers Single, Node and DJ, in that order", () => {
  const view = render(<ModeSelect />);

  const modes = view.getAllByRole("button");
  expect(modes.map((mode) => mode.getAttribute("aria-label"))).toEqual([
    "Single",
    "Node",
    "DJ",
  ]);
  expect(view.queryByRole("button", { name: "Multiple" })).toBeNull();
  expect(
    view.getByRole("button", { name: "Node" }).getAttribute("aria-pressed")
  ).toBe("true");
});

test("shows a legacy multiple mode as Node", () => {
  storedMode = "multiple";
  const view = render(<ModeSelect />);

  expect(
    view.getByRole("button", { name: "Node" }).getAttribute("aria-pressed")
  ).toBe("true");
});

test("a mode chosen before a first visit has settings starts once it has", async () => {
  const { modeLifecycleRequests } =
    await import("@/lib/mode-lifecycle-requests");
  const { getSettings, setPlayerMode, settingsCollection } =
    await import("@/lib/collections/settings");
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  const settle = () => act(() => Bun.sleep(5));
  if (getSettings()) {
    settingsCollection.delete("app-settings");
  }
  storedMode = null;
  const view = render(<ModeSelect />);

  fireEvent.click(view.getByRole("button", { name: "Node" }));
  await settle();
  expect(requestMode).not.toHaveBeenCalled();
  setPlayerMode("single");
  await settle();
  expect(requestMode.mock.calls).toEqual([["node"]]);
  requestMode.mockRestore();
});

test("another mode can be chosen while the page's first one starts", async () => {
  const { modeLifecycleRequests } =
    await import("@/lib/mode-lifecycle-requests");
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  const snapshot = spyOn(modeLifecycleRequests, "getTransitionSnapshot");
  const settle = () => act(() => Bun.sleep(5));
  storedMode = "single";

  for (const [currentMode, isTaken] of [
    [null, true],
    ["single", false],
  ] as const) {
    snapshot.mockReturnValue({
      currentMode,
      error: null,
      phase: "activating",
      requestedMode: "node",
    });
    const view = render(<ModeSelect />);
    await settle();
    fireEvent.click(view.getByRole("button", { name: "DJ" }));
    await settle();
    expect(requestMode.mock.calls).toEqual(isTaken ? [["dj"]] : []);
    requestMode.mockClear();
    view.unmount();
  }
  snapshot.mockRestore();
  requestMode.mockRestore();
});
