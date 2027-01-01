import type { Radio } from "@/lib/audio";
import { preparePlaybackSessions } from "@/lib/collections/initialize";
import { loadOnce } from "@/lib/load-once";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import type { PlayerMode } from "@/lib/normalize-player-mode";

type ModeComponentProps = { radios?: Radio[] };
type ModeScreen = { default: React.ComponentType<ModeComponentProps> };

/**
 * The screens that are there. React draws them in one go, but what it has to wait for in small
 * pieces: between those a slow phone does as much again, and all that changes meanwhile makes it
 * begin anew.
 */
export const loadedModes: Partial<
  Record<PlayerMode, React.ComponentType<ModeComponentProps>>
> = {};

export const loadMode = (
  mode: PlayerMode,
  importScreen: () => Promise<React.ComponentType<ModeComponentProps>>,
  importPlayer: () => Promise<unknown>,
  importStarter: () => Promise<unknown> = () =>
    import("@/lib/mode-lifecycle-requests")
) =>
  loadOnce(async (): Promise<ModeScreen> => {
    const [screen] = await Promise.all([
      importScreen(),
      preparePlaybackSessions(),
      importPlayer(),
      importStarter(),
    ]);
    loadedModes[mode] = screen;
    return { default: screen };
  });

export const loadSingleRadio = loadMode(
  "single",
  () => import("./single").then((module) => module.SingleRadio),
  () => import("@/lib/player/single")
);

const loadNode = loadMode(
  "node",
  () => import("./node").then((module) => module.NodeRadios),
  () => import("@/lib/player/node")
);

export const loadDjPlayer = loadMode(
  "dj",
  () => import("./dj/dj-player").then((module) => module.DjPlayer),
  () => import("@/lib/player/dj")
);

export function loadNodeRadios() {
  // Match useIsMobile's 768px breakpoint. Keep the same dynamic boundary as
  // Node's shell, including its SSR guard; phones keep their existing discovery.
  if (
    !import.meta.env.SSR &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(max-width: 767px)").matches
  ) {
    // The shell asks for it again as it shows it, and tells if that fails.
    import("./node/node-canvas").catch(() => undefined);
  }
  return loadNode();
}

/** Preloads a mode's chunk; a legacy or unknown mode is normalised first. */
export function preloadRadioMode(mode: unknown) {
  return {
    dj: loadDjPlayer,
    node: loadNodeRadios,
    single: loadSingleRadio,
  }[normalizePlayerMode(mode)]();
}
