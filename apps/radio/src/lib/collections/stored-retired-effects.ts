import {
  convertRetiredChain,
  convertRetiredNodes,
  isStored,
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

/** What the sessions' storage holds: rows of `{ data, versionKey }`. */
export function convertStoredSessions(rows: unknown): unknown {
  return isStored(rows)
    ? Object.fromEntries(
        Object.entries(rows).map(([key, row]) => [
          key,
          isStored(row) && "data" in row
            ? { ...row, data: convertStoredSession(row.data) }
            : row,
        ])
      )
    : rows;
}
