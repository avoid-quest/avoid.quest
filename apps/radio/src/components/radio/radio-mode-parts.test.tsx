import { expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";

import * as errorSdk from "@avoid.quest/error";
import { JSDOM } from "jsdom";

import type { ModeTransitionSnapshot } from "@/lib/mode-lifecycle-manager";
import { isPlayerMode } from "@/lib/normalize-player-mode";
import type { PlayerMode } from "@/lib/normalize-player-mode";

const LABELS = { dj: "DJ", node: "Node", single: "Single" };
const starter = "src/lib/mode-lifecycle-requests.ts";
const PARTS = {
  dj: {
    player: "src/lib/player/dj.ts",
    screen: "src/components/radio/dj/dj-player.tsx",
    starter,
  },
  node: {
    player: "src/lib/player/node.ts",
    screen: "src/components/radio/node/index.tsx",
    starter,
  },
  single: {
    player: "src/lib/player/single.ts",
    screen: "src/components/radio/single/index.tsx",
    starter,
  },
};

const mode = process.env.AVOID_QUEST_PARTS_MODE;
const missing = process.env.AVOID_QUEST_PARTS_MISSING ?? "";
const entry = process.env.AVOID_QUEST_PARTS_ENTRY;

const isOn = (wanted: PlayerMode): ModeTransitionSnapshot => ({
  currentMode: wanted,
  error: null,
  phase: "active",
  requestedMode: null,
});

const openPage = async (savedMode: PlayerMode) => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "https://radio.test",
  });
  const { window: page } = dom;
  class NoObserver {
    disconnect = () => undefined;
    observe = () => undefined;
    unobserve = () => undefined;
  }
  Object.assign(page, {
    IntersectionObserver: NoObserver,
    matchMedia: () => ({
      addEventListener: () => undefined,
      addListener: () => undefined,
      matches: true,
      removeEventListener: () => undefined,
      removeListener: () => undefined,
    }),
    ResizeObserver: NoObserver,
    scrollTo: () => undefined,
  });
  for (const name of Object.getOwnPropertyNames(page)) {
    if (!(name in globalThis)) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: Reflect.get(page, name),
        writable: true,
      });
    }
  }
  for (const [name, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: page.navigator,
    window: page,
  })) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value,
      writable: true,
    });
  }

  const { initializeSettings, setPlayerMode } =
    await import("@/lib/collections/settings");
  await initializeSettings();
  setPlayerMode(savedMode);
  const { initializeRootCollections } =
    await import("@/lib/root/root-bootstrap");
  await initializeRootCollections();

  const { act, configure, fireEvent, render, waitFor } =
    await import("@testing-library/react");
  configure({ asyncUtilTimeout: 4000 });
  const { Toaster } = await import("sonner");
  const { ModeSelect } = await import("@/components/settings/mode-select");
  const { Radios } = await import("./index");
  const { QueryClient, QueryClientProvider } =
    await import("@tanstack/react-query");
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ModeSelect />
      <Radios />
      <Toaster />
    </QueryClientProvider>
  );
  const press = (name: string) =>
    fireEvent.click(view.getByRole("button", { name }));
  return { act, press, setPlayerMode, view, waitFor };
};

const openInAnotherProcess = async (
  playerMode: PlayerMode,
  way: string,
  file: string
) => {
  const child = Bun.spawn([process.execPath, "test", import.meta.path], {
    env: {
      ...process.env,
      AVOID_QUEST_PARTS_ENTRY: way,
      AVOID_QUEST_PARTS_MISSING: file,
      AVOID_QUEST_PARTS_MODE: playerMode,
    },
    stderr: "pipe",
    stdout: "pipe",
    timeout: 5000,
  });
  const [stderr, exitCode] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return exitCode === 0 ? [] : [`${playerMode}: ${stderr}`];
};

if (isPlayerMode(mode)) {
  const isNeverNeeded = entry === "never needed";
  let isMissing = !isNeverNeeded;
  let timesAsked = 0;
  Bun.plugin({
    name: "a file that can't be had",
    setup(build) {
      build.onLoad(
        { filter: new RegExp(`${RegExp.escape(missing)}$`, "u") },
        ({ path }) => {
          timesAsked += 1;
          if (isMissing) {
            throw new TypeError("Failed to fetch dynamically imported module");
          }
          return { contents: readFileSync(path, "utf-8"), loader: "tsx" };
        }
      );
    },
  });
  const lost: unknown[] = [];
  process.on("unhandledRejection", (error) => lost.push(error));
  const label = LABELS[mode];
  const reports = spyOn(errorSdk, "captureError").mockReturnValue(undefined);
  spyOn(console, "error").mockReturnValue(undefined);

  const isOpening = entry === "opening" || entry === "leaving it";
  const { act, press, setPlayerMode, view, waitFor } = await openPage(
    isOpening ? mode : "single"
  );

  test(`${mode} ${entry} without ${missing}`, async () => {
    const { modes, modeTransitionStore, pausePlayer } =
      await import("@/lib/player/current");
    const running = () => modeTransitionStore.state;
    const nothingIsOn = { currentMode: null, error: null, phase: "inactive" };

    if (isNeverNeeded) {
      await waitFor(() => expect(running()).toEqual(isOn("single")));
      press("Node");
      await waitFor(() => expect(running()).toEqual(isOn("node")));
      await waitFor(() =>
        expect(
          view
            .getByRole("button", { name: "Node" })
            .getAttribute("aria-pressed")
        ).toBe("true")
      );
      press("Single");
      await waitFor(() => expect(running()).toEqual(isOn("single")));
      pausePlayer();
      const { createModeLifecycleRegistry } =
        await import("@/lib/mode-lifecycle-manager");
      await createModeLifecycleRegistry()[mode].deactivate();
      expect(timesAsked).toBe(0);
      return;
    }

    if (isOpening) {
      await view.findByText(`Couldn't load ${label} mode.`);
      expect(reports).toHaveBeenCalledTimes(1);
      expect(running()).toMatchObject(nothingIsOn);

      if (entry === "leaving it") {
        press("Single");
        await waitFor(() => expect(running()).toEqual(isOn("single")));
        await act(() => Bun.sleep(50));
        expect(view.queryByRole("alert")).toBeNull();
        expect(view.queryByText("Try again")).toBeNull();
        expect(reports).toHaveBeenCalledTimes(1);
        expect(lost).toEqual([]);
        return;
      }

      press("Retry");
      await view.findByText(
        `Couldn't load ${label} mode, even after retrying.`
      );
      expect(reports).toHaveBeenCalledTimes(2);
      expect(running()).toMatchObject(nothingIsOn);
      expect(view.queryByText("Try again")).toBeNull();

      isMissing = false;
      press("Retry");
      await waitFor(() => expect(running()).toEqual(isOn(mode)));
      expect(view.queryByRole("alert")).toBeNull();
      expect(modes.player).toBeDefined();
      expect(
        view.getByRole("button", { name: label }).getAttribute("aria-pressed")
      ).toBe("true");
    } else {
      await waitFor(() => expect(running()).toEqual(isOn("single")));
      if (!modes.single) {
        throw new Error("Single has no player");
      }
      const stopSingle = spyOn(modes.single, "deactivate");
      if (entry === "switching") {
        press(label);
      } else {
        act(() => setPlayerMode(mode));
      }

      await view.findByText(`Couldn't load ${label} mode`);
      expect(reports).toHaveBeenCalledTimes(1);
      press("Try again");
      await waitFor(() => expect(reports).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(view.getAllByRole("button", { name: "Try again" })).toHaveLength(
          1
        )
      );
      expect(running()).toEqual(isOn("single"));
      expect(stopSingle).not.toHaveBeenCalled();
      expect(modes.player?.mix.channels).toHaveProperty("single");
      expect(
        view
          .getByRole("button", { name: "Single" })
          .getAttribute("aria-pressed")
      ).toBe("true");

      isMissing = false;
      press("Try again");
      await waitFor(() => expect(running()).toEqual(isOn(mode)));
      expect(stopSingle).toHaveBeenCalledTimes(1);
      expect(modes.player?.mix.channels).not.toHaveProperty("single");
    }
    for (const [error, context] of reports.mock.calls) {
      expect(String(error)).toMatch(/Failed to fetch|lazy chunk/u);
      expect(context).toMatchObject({
        operation: "lazy-load",
        tags: { feature: `${label} mode` },
      });
    }
    expect(lost).toEqual([]);
  });
} else {
  const ALL = ["single", "node", "dj"] as const;
  const BESIDE_SINGLE = ["node", "dj"] as const;
  const cases = [
    ["opening", "screen", ALL],
    ["opening", "player", ALL],
    ["opening", "starter", ALL],
    ["leaving it", "screen", BESIDE_SINGLE],
    ["switching", "screen", BESIDE_SINGLE],
    ["switching", "player", BESIDE_SINGLE],
    ["another tab", "player", BESIDE_SINGLE],
    ["never needed", "player", ["dj"]],
  ] as const;
  test.each(cases)(
    "a mode starts whole or says that it can't load: %s without its %s",
    async (way, part, playerModes) => {
      const failures = await Promise.all(
        playerModes.map((each) =>
          openInAnotherProcess(each, way, PARTS[each][part])
        )
      );
      expect(failures.flat()).toEqual([]);
    }
  );
}
