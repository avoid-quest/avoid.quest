import { Store } from "@tanstack/react-store";

import { getPlaybackSession } from "@/lib/collections/playback-sessions";
import type {
  PlaybackChannelRecord,
  PlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";
import type { SavedMix } from "@/lib/player/mix";

export const djDesk = new Store<SavedMix | undefined>(undefined);

export function asPlayedHere(
  saved: PlaybackSessionRecord | undefined
): PlaybackSessionRecord | undefined {
  const here = djDesk.state;
  if (saved?.id !== "dj" || !here) {
    return saved;
  }
  const decks = new Map(Object.entries(here.decks));
  return {
    ...saved,
    ...here.mixer,
    channels: saved.channels.map((channel) => ({
      ...channel,
      ...decks.get(channel.id),
    })),
  };
}

export const getDjSession = (): PlaybackSessionRecord | undefined =>
  asPlayedHere(getPlaybackSession("dj"));

export const getDjDeck = (deckId: string): PlaybackChannelRecord | undefined =>
  getDjSession()?.channels.find(({ id }) => id === deckId);
