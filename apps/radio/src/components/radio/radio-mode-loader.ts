import type { Radio } from "@/lib/audio";
import { preparePlaybackSessions } from "@/lib/collections/initialize";
import { loadOnce } from "@/lib/load-once";
import type { ModeLifecycleRequests } from "@/lib/mode-lifecycle-requests";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import type { PlayerMode } from "@/lib/normalize-player-mode";

type ModeScreen = React.ComponentType<{ radios?: Radio[] }>;
export type LoadedMode = {
  default: ModeScreen;
  requests: ModeLifecycleRequests;
};

export const loadedModes: Partial<Record<PlayerMode, ModeScreen>> = {};

const loadMode = (
  mode: PlayerMode,
  importScreen: () => Promise<ModeScreen>,
  importPlayer: () => Promise<unknown>
) =>
  loadOnce(async (): Promise<LoadedMode> => {
    const [screen, { modeLifecycleRequests }] = await Promise.all([
      importScreen(),
      import("@/lib/mode-lifecycle-requests"),
      importPlayer(),
      preparePlaybackSessions(),
    ]);
    loadedModes[mode] = screen;
    return { default: screen, requests: modeLifecycleRequests };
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

const loaders: Record<PlayerMode, () => Promise<LoadedMode>> = {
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

export const preloadRadioMode = (mode: unknown): Promise<LoadedMode> =>
  loaders[normalizePlayerMode(mode)]();
