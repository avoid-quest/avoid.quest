import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { JSDOM } from "jsdom";
import { toast } from "sonner";

import { writeLegacyRecord } from "@/lib/collections/migrations/legacy-records";
import {
  getSettings,
  setPlayerMode,
  settingsCollection,
} from "@/lib/collections/settings";

const SETTINGS_ID = "app-settings";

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
const storeMode = async (mode: string | null) => {
  if (getSettings()) {
    settingsCollection.delete(SETTINGS_ID);
  }
  if (mode) {
    await writeLegacyRecord(settingsCollection, {
      id: SETTINGS_ID,
      player: { mode, restoreStateOnLoad: true },
    });
  }
};

const loader = await import("@/components/radio/radio-mode-loader");
const { modeLifecycleRequests } = await import("@/lib/mode-lifecycle-requests");
const { modeTransitionStore } = await import("@/lib/player/current");
const { modeWishStore } = await import("@/lib/mode-lifecycle-boot");
const noWish = modeWishStore.state;
const preload = spyOn(loader, "preloadRadioMode");
let ModeSelect: (typeof import("./mode-select"))["ModeSelect"];

beforeAll(async () => {
  preload.mockResolvedValue(modeLifecycleRequests);
  ({ ModeSelect } = await import("./mode-select"));
});
afterAll(() => preload.mockRestore());

const settle = () => act(() => jest.advanceTimersByTimeAsync(5));

beforeEach(async () => {
  await storeMode("node");
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  modeWishStore.setState(() => noWish);
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  preload.mockReset();
  preload.mockResolvedValue(modeLifecycleRequests);
  if (getSettings()) {
    settingsCollection.delete(SETTINGS_ID);
  }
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

test("shows a legacy multiple mode as Node", async () => {
  await storeMode("multiple");
  const view = render(<ModeSelect />);

  expect(
    view.getByRole("button", { name: "Node" }).getAttribute("aria-pressed")
  ).toBe("true");
});

test("a mode chosen before a first visit has settings starts once it has", async () => {
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  await storeMode(null);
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
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  const before = modeTransitionStore.state;
  await storeMode("single");

  for (const [currentMode, isTaken] of [
    [null, true],
    ["single", false],
  ] as const) {
    modeTransitionStore.setState(() => ({
      currentMode,
      error: null,
      phase: "activating",
      requestedMode: "node",
    }));
    const view = render(<ModeSelect />);
    await settle();
    fireEvent.click(view.getByRole("button", { name: "DJ" }));
    await settle();
    expect(requestMode.mock.calls).toEqual(isTaken ? [["dj"]] : []);
    requestMode.mockClear();
    view.unmount();
  }
  modeTransitionStore.setState(() => before);
  requestMode.mockRestore();
});

test("a mode loads from the touch on, and isn't asked for before all of it is there", async () => {
  const requestMode = spyOn(
    modeLifecycleRequests,
    "requestMode"
  ).mockResolvedValue();
  const synchronizeMode = spyOn(
    modeLifecycleRequests,
    "synchronizeMode"
  ).mockResolvedValue();
  const report = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
  const tell = spyOn(toast, "error").mockReturnValue("");
  const dismiss = spyOn(toast, "dismiss").mockReturnValue("");
  await storeMode("single");
  const loading = Promise.withResolvers<typeof modeLifecycleRequests>();
  preload.mockReturnValue(loading.promise);
  const view = render(<ModeSelect />);
  const dj = view.getByRole("button", { name: "DJ" });

  fireEvent.pointerDown(dj);
  expect(preload.mock.calls).toEqual([["dj"]]);
  fireEvent.click(dj);
  await settle();
  expect(requestMode).not.toHaveBeenCalled();
  expect(dj.getAttribute("aria-busy")).toBe("true");
  preload.mockResolvedValue(modeLifecycleRequests);
  loading.reject(new TypeError("Failed to fetch"));
  await settle();
  expect(requestMode).not.toHaveBeenCalled();
  expect(dj.hasAttribute("disabled")).toBe(false);
  expect(report).toHaveBeenCalledTimes(1);
  expect(tell).toHaveBeenCalledTimes(1);

  fireEvent.click(dj);
  await settle();
  expect(requestMode.mock.calls).toEqual([["dj"]]);
  expect(tell).toHaveBeenCalledTimes(1);
  requestMode.mockRestore();
  synchronizeMode.mockRestore();
  report.mockRestore();
  tell.mockRestore();
  dismiss.mockRestore();
});
