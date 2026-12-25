import { computeCrossfadeGains } from "@avoid.quest/media/effects";

import type { GraphEdge, GraphNode } from "./schema";

/** An end of a Crossfade's fader, and the input it opens. */
type CrossfadeSide = "a" | "b";

const SIDES: ReadonlyMap<string, CrossfadeSide> = new Map([
  ["in:audio:a", "a"],
  ["in:audio:b", "b"],
]);

/**
 * How much of `side` is heard at `position`, as on DJ's crossfader: both are
 * 3 dB down halfway. A closed side stays just above 0, from where a modulator
 * can open it.
 */
export function crossfadeGain(side: CrossfadeSide, position: number): number {
  const { gainA, gainB } = computeCrossfadeGains(position);
  return Math.max(Number.EPSILON, side === "a" ? gainA : gainB);
}

/** What the fader does to a cable into `target`; nothing, unless that is a Crossfade. */
export function crossfadeOf(
  target: GraphNode | undefined,
  { targetHandle }: Pick<GraphEdge, "targetHandle">
): { gain: number; side: CrossfadeSide } | undefined {
  const side = SIDES.get(targetHandle);
  return target?.type === "crossfade" && side
    ? { gain: crossfadeGain(side, target.data.position), side }
    : undefined;
}
