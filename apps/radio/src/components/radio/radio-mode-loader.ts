import type { Radio } from "@/lib/audio";
import { preparePlaybackSessions } from "@/lib/collections/initialize";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import type { PlayerMode } from "@/lib/normalize-player-mode";

type ModeComponentProps = { radios?: Radio[] };

/**
 * The screens that are there. React draws them in one go, but what it has to wait for in small
 * pieces: between those a slow phone does as much again, and all that changes meanwhile makes it
 * begin anew.
 */
export const loadedModes: Partial<
  Record<PlayerMode, React.ComponentType<ModeComponentProps>>
> = {};

let singlePromise:
  | Promise<{
      default: React.ComponentType<ModeComponentProps>;
    }>
  | undefined;
let nodePromise:
  | Promise<{
      default: React.ComponentType<ModeComponentProps>;
    }>
  | undefined;
let djPromise:
  | Promise<{ default: React.ComponentType<ModeComponentProps> }>
  | undefined;

export function loadSingleRadio() {
  singlePromise ??= Promise.all([
    import("./single"),
    preparePlaybackSessions(),
    // The screen asks for it as it first shows.
    import("@/lib/on-player/single"),
  ])
    .then(([component]) => {
      loadedModes.single = component.SingleRadio;
      return { default: component.SingleRadio };
    })
    .catch((error: unknown) => {
      singlePromise = undefined;
      throw error;
    });
  return singlePromise;
}

export function loadNodeRadios() {
  // Match useIsMobile's 768px breakpoint. Keep the same dynamic boundary as
  // Node's shell, including its SSR guard; phones keep their existing discovery.
  if (
    !import.meta.env.SSR &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(max-width: 767px)").matches
  ) {
    import("./node/node-canvas").catch((error: unknown) => {
      console.error("[radio] Failed to preload Node canvas:", error);
    });
  }
  nodePromise ??= Promise.all([import("./node"), preparePlaybackSessions()])
    .then(([component]) => {
      loadedModes.node = component.NodeRadios;
      return { default: component.NodeRadios };
    })
    .catch((error: unknown) => {
      nodePromise = undefined;
      throw error;
    });
  return nodePromise;
}

export function loadDjPlayer() {
  djPromise ??= Promise.all([
    import("./dj/dj-player"),
    preparePlaybackSessions(),
    // The screen asks for its decks as it first shows.
    import("@/lib/on-player/dj"),
  ])
    .then(([component]) => {
      loadedModes.dj = component.DjPlayer;
      return { default: component.DjPlayer };
    })
    .catch((error: unknown) => {
      djPromise = undefined;
      throw error;
    });
  return djPromise;
}

/** Preloads a mode's chunk; a legacy or unknown mode is normalised first. */
export function preloadRadioMode(mode: unknown) {
  return {
    dj: loadDjPlayer,
    node: loadNodeRadios,
    single: loadSingleRadio,
  }[normalizePlayerMode(mode)]();
}
