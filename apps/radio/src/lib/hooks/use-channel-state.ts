import type {
  PlaybackChannelRecord,
  PlaybackSessionId,
} from "@/lib/collections/playback-sessions";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";
import type { ChannelRuntimeState } from "@/lib/stores/playback-runtime-store";

import { usePlaybackSessionSelector } from "./use-dj-session";

/** A channel as views render it. */
type ChannelViewState = PlaybackChannelRecord & ChannelRuntimeState;

export function useChannelState(
  sessionId: PlaybackSessionId,
  channelId: string
): ChannelViewState | null {
  const runtime = usePlaybackChannelRuntimeView(channelId);
  const persisted = usePlaybackSessionSelector(sessionId, (session) =>
    session?.channels.find((channel) => channel.id === channelId)
  );
  return persisted ? { ...persisted, ...runtime } : null;
}
