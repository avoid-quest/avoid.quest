import { Store, useStore } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import { getPlaybackChannel } from "@/lib/collections/playback-sessions";
import type { DeckId } from "@/lib/dj-deck";
import { useDjMediaDeck } from "@/lib/hooks/use-dj-state";
import type { UnifiedSearchResult } from "@/lib/platform-types";

import { setDjError } from "./dj-runtime-store";
import { usePlaybackChannelRuntimeView } from "./playback-runtime-store";

/** Every load gets its own id, while a stream's address can change under it. */
const idOf = (radio: Radio | null) =>
  radio ? String(radio.id ?? radio.name) : null;
export const isSameSource = (one: Radio | null, other: Radio | null) =>
  idOf(one) === idOf(other);

export type Arrival = {
  /** What the deck has until then. */
  readonly before: Radio | null;
  /** What is known of it already: its names, its cover, maybe its length. */
  readonly radio: Radio;
  readonly stop: () => void;
};

/** Shows what is on its way, until the function it returns is called. */
export type ShowArrival = (radio: Radio, stop: () => void) => () => void;

const arrivals = new Store<Readonly<Partial<Record<DeckId, Arrival>>>>({});

/** What is on its way to a deck, which shows it as if it were there. */
export function useArrival(deckId: DeckId): Arrival | null {
  const arrival = useStore(arrivals, (all) => all[deckId]);
  const { radio } = useDjMediaDeck(deckId);
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(deckId);
  // Once the deck plays, or has something else, that is what it shows.
  return arrival &&
    !(isPlaying || isLoading) &&
    isSameSource(radio, arrival.before)
    ? arrival
    : null;
}

export const showArrivalOn =
  (deckId: DeckId): ShowArrival =>
  (radio, stop) => {
    // The deck shows the newest, so the one it takes the place of doesn't land any more.
    arrivals.state[deckId]?.stop();
    setDjError(null, deckId);
    const before = getPlaybackChannel("dj", deckId)?.radio ?? null;
    const arrival = { before, radio, stop };
    arrivals.setState((all) => ({ ...all, [deckId]: arrival }));
    return () =>
      arrivals.setState((all) =>
        all[deckId] === arrival ? { ...all, [deckId]: undefined } : all
      );
  };

/** Something a platform has, before Radio knows its stream. */
export function arrivingRadio({
  artist,
  artwork,
  duration,
  platform = "bandcamp",
  title,
}: {
  artist?: string | undefined;
  artwork?: string | undefined;
  duration?: number | undefined;
  platform?: UnifiedSearchResult["platform"];
  title: string;
}): Radio {
  return {
    id: "arriving",
    logoUrl: artwork,
    name: title,
    platformMetadata: {
      artist,
      artwork,
      duration,
      itemType: "track",
      name: title,
      platform,
      url: "",
    } as Radio["platformMetadata"],
    streamUrl: "",
  };
}
