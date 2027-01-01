import { DEFAULT_EFFECT_TEMPO } from "@avoid.quest/media/opendaw";

import type {
  PlaybackChannelRecord,
  PlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";

import type { NodeGraph } from "./schema";

export function nodeSessionRecord(
  graph: NodeGraph,
  channels: PlaybackChannelRecord[] = [],
  masterVolume = 1
): PlaybackSessionRecord {
  return {
    activeChannelId: null,
    channels,
    crossfadePosition: 0.5,
    graph,
    headphoneVolume: 1,
    id: "node",
    masterVolume,
    tempo: DEFAULT_EFFECT_TEMPO,
  };
}
