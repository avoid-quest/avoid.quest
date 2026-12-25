import {
  isStored,
  oldKnob,
  olderReleasesTake,
  withOldNames,
} from "@/lib/audio/dsp/effects/old-names";
import type { Stored } from "@/lib/audio/dsp/effects/old-names";
import {
  convertRetiredChain,
  convertRetiredEffect,
  convertRetiredNodes,
  openDawPlayed,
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

const effectOf = (node: unknown): Stored | undefined =>
  isStored(node) && isStored(node.data) && isStored(node.data.effect)
    ? node.data.effect
    : undefined;

/** A patch as version 2 has it. With something in it that this can't say it stays version 3, which older releases show and don't write over. */
function withOldPatch(graph: Stored): Stored {
  const { edges, nodes } = graph;
  if (
    !(graph.version === 3 && Array.isArray(edges) && Array.isArray(nodes)) ||
    !nodes.map(effectOf).every((each) => !each || olderReleasesTake(each))
  ) {
    return graph;
  }
  const types = new Map<unknown, string>();
  const older = nodes.map((node: unknown) => {
    const effect = effectOf(node);
    if (!(effect && isStored(node) && isStored(node.data))) {
      return node;
    }
    types.set(node.id, String(effect.type));
    const old = withOldNames(effect);
    return { ...node, data: { ...node.data, effect: old }, type: old.type };
  });
  return {
    ...graph,
    edges: edges.map((edge: unknown) => {
      const type = isStored(edge) && types.get(edge.target);
      const parameter =
        type && isStored(edge) && oldKnob(type, String(edge.parameter));
      return parameter && isStored(edge) ? { ...edge, parameter } : edge;
    }),
    nodes: older,
    version: 2,
  };
}

/** A session with its effects as releases before openDAW's names read them: `convertStoredSession` the other way round. */
export function withOldEffects(session: Stored): Stored {
  const { channels, graph } = session;
  return {
    ...session,
    ...(Array.isArray(channels) && {
      channels: channels.map((channel: unknown) =>
        isStored(channel) && Array.isArray(channel.effects)
          ? { ...channel, effects: channel.effects.map(withOldNames) }
          : channel
      ),
    }),
    ...(isStored(graph) && { graph: withOldPatch(graph) }),
  };
}

/**
 * For `JSON.stringify`: `withOldEffects`, and a mark on each session that its
 * branches are balanced as openDAW does it, on Radio's own engine, too. A
 * patch that Node mode hasn't settled yet is saved as it was, without: a tab
 * with the last release can still save the same patch over it.
 */
export function withBalanceMark(_key: string, value: unknown): unknown {
  const graph = isStored(value) && isStored(value.graph) && value.graph;
  // By their values: a Werkstatt script can name a parameter `graph`.
  if (!(isStored(value) && (graph || Array.isArray(value.channels)))) {
    return value;
  }
  if (graph && graph.equalPower === true) {
    const { equalPower: _, ...unsettled } = graph;
    return withOldEffects({ ...value, graph: unsettled });
  }
  return { ...withOldEffects(value), balanced: true };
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
  return Array.isArray(channels) && !openDawPlayed()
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
