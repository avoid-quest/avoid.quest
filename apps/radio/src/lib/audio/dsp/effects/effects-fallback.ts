import type { OpenDawFallbackCause } from "@avoid.quest/media/opendaw";

/** Why effects run on the compatibility engine instead of openDAW. */
export type EffectsFallbackCause = OpenDawFallbackCause;

/**
 * Whether openDAW played the effects on the engine that Radio had before `createPlayer`, as it never
 * did in Safari. This says how loud old sessions were where they were saved, and they are converted by it.
 */
export const openDawPlays = (): boolean =>
  globalThis.crossOriginIsolated === true &&
  typeof AudioWorkletNode === "function";
