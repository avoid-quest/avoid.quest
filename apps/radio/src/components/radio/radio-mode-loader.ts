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

export const loadSingleRadio = loadOnce(async (): Promise<ModeScreen> => {
  const [component] = await Promise.all([
    import("./single"),
    preparePlaybackSessions(),
    // The screen asks for it as it first shows.
    import("@/lib/player/single"),
  ]);
  loadedModes.single = component.SingleRadio;
  return { default: component.SingleRadio };
});

const loadNode = loadOnce(async (): Promise<ModeScreen> => {
  const [component] = await Promise.all([
    import("./node"),
    preparePlaybackSessions(),
  ]);
  loadedModes.node = component.NodeRadios;
  return { default: component.NodeRadios };
});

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

export const loadDjPlayer = loadOnce(async (): Promise<ModeScreen> => {
  const [component] = await Promise.all([
    import("./dj/dj-player"),
    preparePlaybackSessions(),
    // The screen asks for its decks as it first shows.
    import("@/lib/player/dj"),
  ]);
  loadedModes.dj = component.DjPlayer;
  return { default: component.DjPlayer };
});

/** Preloads a mode's chunk; a legacy or unknown mode is normalised first. */
export function preloadRadioMode(mode: unknown) {
  return {
    dj: loadDjPlayer,
    node: loadNodeRadios,
    single: loadSingleRadio,
  }[normalizePlayerMode(mode)]();
}
