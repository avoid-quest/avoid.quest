import { createDefaultChannel } from "@/lib/collections/playback-sessions";
import type { PlaybackChannelRecord } from "@/lib/collections/playback-sessions";

import type { EnginePlan } from "./compile";

export function deriveNodeChannels(
  plan: Pick<EnginePlan, "lanes">,
  previous: readonly PlaybackChannelRecord[] = []
): PlaybackChannelRecord[] {
  const previousById = new Map(
    previous.map((channel) => [channel.id, channel])
  );
  return [...plan.lanes.values()].map((lane, order) => {
    const base =
      previousById.get(lane.channelId) ??
      createDefaultChannel(lane.channelId, "node", order);
    return {
      ...base,
      cueEnabled: lane.cueListen,
      effects: lane.effects,
      filter: lane.filter
        ? { ...lane.filter, enabled: true, gain: 0 }
        : { ...base.filter, enabled: false },
      id: lane.channelId,
      muted: lane.muted,
      order,
      pan: lane.pan,
      radio: lane.radio,
      repeat: lane.transport?.loop ?? false,
      role: "node",
      speed: lane.transport?.speed ?? 1,
      volume: lane.volume,
    };
  });
}
