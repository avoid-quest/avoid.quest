import { Store, useSelector } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import type { DeckId } from "@/lib/dj-deck";
import { useDjMediaDeck } from "@/lib/hooks/use-dj-state";

import { getDjDeck } from "./dj-desk-store";
import { setDjError } from "./dj-runtime-store";
import { usePlaybackChannelRuntimeView } from "./playback-runtime-store";

const idOf = (radio: Radio | null) =>
  radio ? String(radio.id ?? radio.name) : null;
export const isSameSource = (one: Radio | null, other: Radio | null) =>
  idOf(one) === idOf(other);

export type Arrival = {
  readonly before: Radio | null;
  readonly radio: Radio;
  readonly stop: () => void;
};

export type ShowArrival = (radio: Radio, stop: () => void) => () => void;

const arrivals = new Store<Readonly<Partial<Record<DeckId, Arrival>>>>({});

export function useArrival(deckId: DeckId): Arrival | null {
  const arrival = useSelector(arrivals, (all) => all[deckId]);
  const { radio } = useDjMediaDeck(deckId);
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(deckId);
  return arrival &&
    !(isPlaying || isLoading) &&
    isSameSource(radio, arrival.before)
    ? arrival
    : null;
}

export const showArrivalOn =
  (deckId: DeckId): ShowArrival =>
  (radio, stop) => {
    arrivals.state[deckId]?.stop();
    setDjError(null, deckId);
    const before = getDjDeck(deckId)?.radio ?? null;
    const arrival = { before, radio, stop };
    arrivals.setState((all) => ({ ...all, [deckId]: arrival }));
    return () =>
      arrivals.setState((all) =>
        all[deckId] === arrival ? { ...all, [deckId]: undefined } : all
      );
  };

export function arrivingRadio({
  artist,
  artwork,
  duration,
  title,
}: {
  artist?: string | undefined;
  artwork?: string | undefined;
  duration?: number | undefined;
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
      platform: "bandcamp",
      url: "",
    },
    streamUrl: "",
  };
}
