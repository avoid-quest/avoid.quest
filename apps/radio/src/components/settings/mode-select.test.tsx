import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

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
void mock.module("@/lib/hooks/use-settings", () => ({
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

const loader = await import("@/components/radio/radio-mode-loader");
const preload = spyOn(loader, "preloadRadioMode");
const screen = { default: () => null };
let ModeSelect: (typeof import("./mode-select"))["ModeSelect"];

beforeAll(async () => {
  preload.mockResolvedValue(screen);
  ({ ModeSelect } = await import("./mode-select"));
});
afterAll(() => preload.mockRestore());

afterEach(() => {
  cleanup();
  preload.mockReset();
  preload.mockResolvedValue(screen);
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

test("a mode loads from the touch on, and the one before stays until it is there", async () => {
  const { modeLifecycleRequests } =
    await import("@/lib/mode-lifecycle-requests");
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  const settle = () => act(() => Bun.sleep(5));
  storedMode = "single";
  const loading = Promise.withResolvers<typeof screen>();
  preload.mockReturnValue(loading.promise);
  const view = render(<ModeSelect />);
  const dj = view.getByRole("button", { name: "DJ" });

  fireEvent.pointerDown(dj);
  expect(preload.mock.calls).toEqual([["dj"]]);
  fireEvent.click(dj);
  await settle();
  expect(requestMode).not.toHaveBeenCalled();
  expect(dj.getAttribute("aria-busy")).toBe("true");
  // Whoever draws the screen says that it can't load, so the switch goes on.
  loading.reject(new TypeError("Failed to fetch"));
  await settle();
  expect(requestMode.mock.calls).toEqual([["dj"]]);
  requestMode.mockRestore();
});
