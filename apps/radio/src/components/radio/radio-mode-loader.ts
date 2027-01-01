import { Store } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import { preparePlaybackSessions } from "@/lib/collections/initialize";
import { loadOnce } from "@/lib/load-once";
import type { ModeLifecycleRequests } from "@/lib/mode-lifecycle-requests";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import type { PlayerMode } from "@/lib/normalize-player-mode";

type ModeScreen = React.ComponentType<{ radios?: Radio[] }>;

export const modeScreensStore = new Store<
  Partial<Record<PlayerMode, ModeScreen>>
>({});

const loadMode = (
  mode: PlayerMode,
  importScreen: () => Promise<ModeScreen>,
  importPlayer: () => Promise<unknown>
) =>
  loadOnce(async (): Promise<ModeLifecycleRequests> => {
    const [screen, { modeLifecycleRequests }] = await Promise.all([
      importScreen(),
      import("@/lib/mode-lifecycle-requests"),
      importPlayer(),
      preparePlaybackSessions(),
    ]);
    modeScreensStore.setState((screens) => ({ ...screens, [mode]: screen }));
    return modeLifecycleRequests;
  });

const preloadCanvasUnlessOnPhone = () => {
  if (
    !import.meta.env.SSR &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(max-width: 767px)").matches
  ) {
    import("./node/node-canvas").catch(() => undefined);
  }
};

const loaders: Record<PlayerMode, () => Promise<ModeLifecycleRequests>> = {
  dj: loadMode(
    "dj",
    () => import("./dj/dj-player").then((module) => module.DjPlayer),
    () => import("@/lib/player/dj")
  ),
  node: loadMode(
    "node",
    () => {
      preloadCanvasUnlessOnPhone();
      return import("./node").then((module) => module.NodeRadios);
    },
    () => import("@/lib/player/node")
  ),
  single: loadMode(
    "single",
    () => import("./single").then((module) => module.SingleRadio),
    () => import("@/lib/player/single")
  ),
};

export const preloadRadioMode = (
  mode: unknown
): Promise<ModeLifecycleRequests> => loaders[normalizePlayerMode(mode)]();
