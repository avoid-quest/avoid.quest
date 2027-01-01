import { expect, mock, spyOn, test } from "bun:test";

import * as errorSdk from "@avoid.quest/error";
import { JSDOM } from "jsdom";

const lifecycle = () => ({
  activate: mock(() => Promise.resolve()),
  deactivate: mock(() => Promise.resolve()),
  getPhase: () => "inactive" as const,
});

const NOTIFICATIONS = /Notifications/u;

const scenario = process.env.AVOID_QUEST_MODE_RECOVERY_TEST;
if (scenario) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "https://radio.test",
  });
  for (const [key, value] of Object.entries({
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    document: dom.window.document,
    Element: dom.window.Element,
    getComputedStyle: dom.window.getComputedStyle,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    MutationObserver: dom.window.MutationObserver,
    matchMedia: () => ({
      addListener: () => undefined,
      matches: false,
      removeListener: () => undefined,
    }),
    Node: dom.window.Node,
    navigator: dom.window.navigator,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    window: dom.window,
  })) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }
  dom.window.matchMedia = globalThis.matchMedia;
  dom.window.scrollTo = () => undefined;

  const { act, cleanup, fireEvent, render, waitFor, within } =
    await import("@testing-library/react");
  const { toast, Toaster } = await import("sonner");
  const { createModeManager } = await import("@/lib/mode-lifecycle-manager");
  const { createModeLifecycleRequests } =
    await import("@/lib/mode-lifecycle-requests");
  const { modeTransitionStore } = await import("@/lib/player/current");
  const { normalizePlayerMode } = await import("@/lib/normalize-player-mode");
  const { initializeSettings, setPlayerMode } =
    await import("@/lib/collections/settings");
  const { playbackSessionsCollection } =
    await import("@/lib/collections/playback-sessions");
  const lifecycles = {
    dj: lifecycle(),
    node: lifecycle(),
    single: lifecycle(),
  };
  lifecycles.dj.activate.mockImplementation(() =>
    Promise.reject(new Error("The audio engine could not start"))
  );
  const isSinglePlaying = scenario === "switch" || scenario === "moved on";
  const manager = createModeManager({
    initialMode: isSinglePlaying ? "single" : null,
    lifecycles,
  });
  const showWhatRuns = () => modeTransitionStore.setState(manager.getSnapshot);
  manager.subscribe(showWhatRuns);
  showWhatRuns();
  const requests = createModeLifecycleRequests({ manager });
  await initializeSettings();
  setPlayerMode(isSinglePlaying ? "single" : "dj");
  const loader = await import("../radio/radio-mode-loader");
  const names = { dj: "DJ", node: "Node", single: "Single" };
  const missing = new Set<unknown>();
  const load = (mode: unknown) => {
    if (missing.has(mode)) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    const loaded = normalizePlayerMode(mode);
    loader.modeScreensStore.setState((screens) => ({
      ...screens,
      [loaded]: () => <p>{names[loaded]} player</p>,
    }));
    return Promise.resolve(requests);
  };
  spyOn(loader, "preloadRadioMode").mockImplementation(load);
  const { initializeRootCollections } =
    await import("@/lib/root/root-bootstrap");
  const { ModeSelect } = await import("./mode-select");
  const { Radios } = await import("../radio");
  const notices = spyOn(toast, "error");
  const reports = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
  spyOn(console, "error").mockReturnValue(undefined);

  const openPage = async () => {
    await playbackSessionsCollection.stateWhenReady();
    for (const id of ["dj", "node", "single"] as const) {
      playbackSessionsCollection.insert({
        activeChannelId: null,
        channels: [],
        crossfadePosition: 0.5,
        headphoneVolume: 1,
        id,
        masterVolume: 1,
      });
    }
    await initializeRootCollections();
    const view = render(
      <>
        <ModeSelect />
        <Radios />
        <Toaster />
      </>
    );
    const modeGroup = within(
      await view.findByRole("group", { name: "Playback mode" })
    );
    return { modeGroup, view };
  };

  if (scenario === "startup") {
    test("a mode that is there and can't start leaves the choice, and the next one shows while it starts", async () => {
      const { modeGroup, view } = await openPage();
      expect(
        await view.findByText("Choose another playback mode to keep listening.")
      ).toBeDefined();
      expect(
        modeGroup
          .getAllByRole("button")
          .every((radio) => radio.getAttribute("aria-pressed") === "false")
      ).toBe(true);
      expect(view.queryByText("DJ player")).toBeNull();
      expect(manager.getSnapshot()).toMatchObject({
        currentMode: null,
        phase: "inactive",
      });
      expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
      expect(notices).not.toHaveBeenCalled();
      expect(reports).toHaveBeenCalledTimes(1);

      await act(() => Bun.sleep(50));
      expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
      expect(reports).toHaveBeenCalledTimes(1);

      const activation = Promise.withResolvers<void>();
      lifecycles.single.activate.mockImplementation(() => activation.promise);
      fireEvent.click(modeGroup.getByRole("button", { name: "Single" }));
      await waitFor(() =>
        expect(manager.getSnapshot()).toMatchObject({
          currentMode: null,
          requestedMode: "single",
        })
      );
      expect(await view.findByText("Single player")).toBeDefined();
      expect(view.queryByText("DJ player")).toBeNull();
      expect(
        modeGroup
          .getAllByRole("button", { pressed: true })
          .map((radio) => radio.getAttribute("aria-label"))
      ).toEqual(["Single"]);
      activation.resolve();
      await waitFor(() =>
        expect(manager.getSnapshot().currentMode).toBe("single")
      );
      expect(view.queryByText("DJ player")).toBeNull();
      expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
      cleanup();
    });
  } else if (scenario === "another tab") {
    test("a page where nothing could start follows the mode of another tab", async () => {
      const { view } = await openPage();
      await view.findByText("Choose another playback mode to keep listening.");
      act(() => setPlayerMode("single"));
      expect(await view.findByText("Single player")).toBeDefined();
      await waitFor(() =>
        expect(manager.getSnapshot().currentMode).toBe("single")
      );
      expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
      expect(reports).toHaveBeenCalledTimes(1);
      cleanup();
    });
  } else if (scenario === "moved on") {
    test("there is one message at a time, and it goes, as does its Try again, when one moves on", async () => {
      const { modeGroup, view } = await openPage();
      await view.findByText("Single player");
      const dj = modeGroup.getByRole("button", { name: "DJ" });
      missing.add("dj");
      const messages = () => view.queryAllByText("Couldn't load DJ mode");

      fireEvent.click(dj);
      await waitFor(() => expect(messages()).toHaveLength(1));
      fireEvent.click(dj);
      await waitFor(() => expect(notices).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(messages()).toHaveLength(1));
      expect(reports).toHaveBeenCalledTimes(2);

      const starting = Promise.withResolvers<void>();
      lifecycles.node.activate.mockImplementation(() => starting.promise);
      const tryAgain = view.getByRole("button", { name: "Try again" });
      fireEvent.click(modeGroup.getByRole("button", { name: "Node" }));
      await waitFor(() =>
        expect(manager.getSnapshot().requestedMode).toBe("node")
      );
      missing.delete("dj");
      fireEvent.click(tryAgain);
      await waitFor(() => expect(messages()).toHaveLength(0));
      starting.resolve();
      await waitFor(() =>
        expect(manager.getSnapshot()).toEqual({
          currentMode: "node",
          error: null,
          phase: "active",
          requestedMode: null,
        })
      );
      await view.findByText("Node player");
      expect(view.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(lifecycles.dj.activate).not.toHaveBeenCalled();
      expect(notices).toHaveBeenCalledTimes(2);
      expect(reports).toHaveBeenCalledTimes(2);
      cleanup();
    });
  } else {
    test("a mode that can't be loaded leaves the one that plays, its screen and its toggle alone", async () => {
      const { modeGroup, view } = await openPage();
      const player = await view.findByText("Single player");
      const dj = modeGroup.getByRole("button", { name: "DJ" });
      const single = modeGroup.getByRole("button", { name: "Single" });
      missing.add("dj");

      fireEvent.click(dj);
      await view.findByText("Couldn't load DJ mode");
      await waitFor(() => expect(dj.hasAttribute("disabled")).toBe(false));
      expect(single.getAttribute("aria-pressed")).toBe("true");
      expect(view.getByText("Single player")).toBe(player);
      expect(view.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(view.getByRole("button", { name: "Try again" })).toBeDefined();
      expect(
        view
          .getByRole("region", { name: NOTIFICATIONS })
          .getAttribute("aria-live")
      ).toBe("polite");
      expect(notices).toHaveBeenCalledTimes(1);
      expect(reports).toHaveBeenCalledTimes(1);

      act(() => setPlayerMode("dj"));
      await waitFor(() => expect(notices).toHaveBeenCalledTimes(2));
      expect(reports).toHaveBeenCalledTimes(2);
      expect(single.getAttribute("aria-pressed")).toBe("true");
      expect(view.getByText("Single player")).toBe(player);
      expect(lifecycles.single.deactivate).not.toHaveBeenCalled();
      expect(lifecycles.dj.activate).not.toHaveBeenCalled();
      expect(manager.getSnapshot()).toEqual({
        currentMode: "single",
        error: null,
        phase: "active",
        requestedMode: null,
      });
      cleanup();
    });
  }
} else {
  test.each(["switch", "moved on", "startup", "another tab"])(
    "a mode that fails leaves the page usable: %s",
    async (entry) => {
      const child = Bun.spawn([process.execPath, "test", import.meta.path], {
        env: { ...process.env, AVOID_QUEST_MODE_RECOVERY_TEST: entry },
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
