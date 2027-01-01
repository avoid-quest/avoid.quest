import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type {
  PlaybackSessionId,
  PlaybackSessionRecord,
  StoredSessionId,
} from "@/lib/collections/playback-sessions";
import { asPlayedHere, djDesk } from "@/lib/stores/dj-desk-store";

import { createCollectionSelector } from "./collection-selector";

const useSessions = createCollectionSelector<
  StoredSessionId,
  PlaybackSessionRecord
>({
  get state() {
    return playbackSessionsCollection.state;
  },
  on: (event, onChange) => playbackSessionsCollection.on(event, onChange),
  subscribeChanges: (onChange, options) => {
    const saved = playbackSessionsCollection.subscribeChanges(
      onChange,
      options
    );
    const desk = djDesk.subscribe(onChange);
    return {
      unsubscribe: () => {
        saved.unsubscribe();
        desk.unsubscribe();
      },
    };
  },
});

export function usePlaybackSessionSelector<T>(
  sessionId: PlaybackSessionId,
  select: (session: PlaybackSessionRecord | undefined) => T
): T {
  return useSessions((sessions) =>
    select(asPlayedHere(sessions.get(sessionId)))
  );
}

export function useDjTempo(): number {
  return usePlaybackSessionSelector("dj", (session) => session?.tempo ?? 120);
}
