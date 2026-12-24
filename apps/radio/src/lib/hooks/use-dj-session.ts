import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type {
  PlaybackSessionId,
  PlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";

import { createCollectionSelector } from "./collection-selector";

const useSessions = createCollectionSelector(playbackSessionsCollection);

export function usePlaybackSessionSelector<T>(
  sessionId: PlaybackSessionId,
  select: (session: PlaybackSessionRecord | undefined) => T
): T {
  return useSessions((sessions) => select(sessions.get(sessionId)));
}

export function useDjTempo(): number {
  return usePlaybackSessionSelector("dj", (session) => session?.tempo ?? 120);
}
