import { computeCrossfadeGains } from "@avoid.quest/media/effects";

import type { GraphEdge, GraphNode } from "./schema";

type CrossfadeSide = "a" | "b";

const SIDES: ReadonlyMap<string, CrossfadeSide> = new Map([
  ["in:audio:a", "a"],
  ["in:audio:b", "b"],
]);

export function crossfadeGain(side: CrossfadeSide, position: number): number {
  const { gainA, gainB } = computeCrossfadeGains(position);
  return Math.max(Number.EPSILON, side === "a" ? gainA : gainB);
}

export function crossfadeOf(
  target: GraphNode | undefined,
  { targetHandle }: Pick<GraphEdge, "targetHandle">
): { gain: number; side: CrossfadeSide } | undefined {
  const side = SIDES.get(targetHandle);
  return target?.type === "crossfade" && side
    ? { gain: crossfadeGain(side, target.data.position), side }
    : undefined;
}
