import { openDawPlays } from "@/lib/audio/dsp/effects/effects-fallback";
import {
  convertRetiredChain,
  convertRetiredEffect,
  convertRetiredNodes,
  isStored,
  withPitchFactor,
} from "@/lib/audio/dsp/effects/retired-effects";
import { getNodeGraphReadOnlyVersion } from "@/lib/node-graph/schema";

/**
 * A stored playback session, converted: its channels' effects and its patch.
 * One from a newer release stays as it is: Node mode opens it read-only.
 */
export function convertStoredSession(session: unknown): unknown {
  if (!isStored(session)) {
    return session;
  }
  const { channels, graph } = session;
  return {
    ...session,
    ...(Array.isArray(channels)
      ? {
          channels: channels.map((channel: unknown) =>
            isStored(channel) && Array.isArray(channel.effects)
              ? { ...channel, effects: convertRetiredChain(channel.effects) }
              : channel
          ),
        }
      : {}),
    ...(graph === undefined || getNodeGraphReadOnlyVersion(graph) !== null
      ? {}
      : { graph: convertRetiredNodes(graph) }),
  };
}

/**
 * For `JSON.stringify`: `withPitchFactor`, and a mark on each session that
 * its branches are balanced as openDAW does it, on Radio's own engine, too. A
 * patch that Node mode hasn't settled yet is saved as it was, without: a tab
 * with the last release can still save the same patch over it.
 */
export function withBalanceMark(key: string, value: unknown): unknown {
  const graph = isStored(value) && isStored(value.graph) && value.graph;
  // By their values: a Werkstatt script can name a parameter `graph`.
  if (!(isStored(value) && (graph || Array.isArray(value.channels)))) {
    return withPitchFactor(key, value);
  }
  if (graph && graph.equalPower === true) {
    const { equalPower: _, ...unsettled } = graph;
    return { ...value, graph: unsettled };
  }
  return { ...value, balanced: true };
}

/**
 * A session as storage or a backup has it, converted. One without the mark is
 * from when Radio's own engine played branches by equal power, and sounds as
 * it did. `openNodeGraph` settles the patch, and Node makes its channels anew.
 */
export function readStoredSession(stored: unknown): unknown {
  const session = convertStoredSession(stored);
  if (!isStored(session)) {
    return session;
  }
  const { balanced, ...rest } = session;
  const { channels, graph } = rest;
  if (balanced === true || getNodeGraphReadOnlyVersion(graph) !== null) {
    return rest;
  }
  if (isStored(graph)) {
    // In the schema's order, or every start would save the session again.
    const { edges, ...others } = graph;
    return { ...rest, graph: { edges, equalPower: true, ...others } };
  }
  return Array.isArray(channels) && !openDawPlays()
    ? {
        ...rest,
        channels: channels.map((channel: unknown) =>
          isStored(channel) && Array.isArray(channel.effects)
            ? {
                ...channel,
                effects: channel.effects.map((effect: unknown) =>
                  convertRetiredEffect(effect, true)
                ),
              }
            : channel
        ),
      }
    : rest;
}

/** What the sessions' storage holds: rows of `{ data, versionKey }`. */
export function convertStoredSessions(rows: unknown): unknown {
  return isStored(rows)
    ? Object.fromEntries(
        Object.entries(rows).map(([key, row]) => [
          key,
          isStored(row) && "data" in row
            ? { ...row, data: readStoredSession(row.data) }
            : row,
        ])
      )
    : rows;
}
