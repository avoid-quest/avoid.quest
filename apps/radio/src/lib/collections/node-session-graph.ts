import { compile } from "@/lib/node-graph/compile";
import type { NodeGraph } from "@/lib/node-graph/schema";
import { deriveNodeChannels } from "@/lib/node-graph/session-channels";
import { buildNodeSessionFromGraph } from "@/lib/node-graph/template-sessions";

import {
  getNodeSessionReadOnlyVersion,
  persistPreparedNodeSession,
  playbackSessionsCollection,
} from "./playback-sessions";
import type { PlaybackSessionRecord } from "./playback-sessions";

export function prepareNodeSessionGraph(
  graph: NodeGraph,
  masterVolume?: number
): PlaybackSessionRecord {
  const session = playbackSessionsCollection.state.get("node");
  if (!session) {
    return playbackSessionsCollection.validateData(
      buildNodeSessionFromGraph(graph, masterVolume),
      "insert"
    );
  }
  const channels = deriveNodeChannels(compile(graph), session.channels);
  return playbackSessionsCollection.validateData(
    {
      ...session,
      activeChannelId: channels.some(
        (channel) => channel.id === session.activeChannelId
      )
        ? session.activeChannelId
        : null,
      channels,
      graph,
      masterVolume: masterVolume ?? session.masterVolume,
    },
    "insert"
  );
}

export function writeNodeSessionGraph(
  graph: NodeGraph,
  masterVolume?: number,
  { replaceReadOnly = false }: { replaceReadOnly?: boolean } = {}
): NodeGraph | null {
  if (!replaceReadOnly && getNodeSessionReadOnlyVersion() !== null) {
    return null;
  }
  return persistPreparedNodeSession(
    graph,
    prepareNodeSessionGraph(graph, masterVolume)
  );
}
