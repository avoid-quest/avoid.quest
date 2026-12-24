// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import type { Radio } from "@/lib/audio";
import { getDjDeckModule } from "@/lib/dj-deck";
import type { DeckId } from "@/lib/dj-deck";
import { showArrivalOn } from "@/lib/stores/deck-arrival-store";
import {
  getPlaybackChannelRuntime,
  usePlaybackChannelRuntimeView,
} from "@/lib/stores/playback-runtime-store";

import { FoundSongs } from "../found-songs";
import { SongVersions } from "../song-versions";

const isBusy = ({
  isLoading,
  isPlaying,
}: {
  isLoading: boolean;
  isPlaying: boolean;
}) => isPlaying || isLoading;

/** The kept songs, for a deck that doesn't play: a song never takes the place of what is heard. */
export function DeckFoundSongs({
  deckId,
  onLoaded,
}: {
  deckId: DeckId;
  /** A song from here is on the deck. */
  onLoaded?: () => void;
}) {
  const isDeckBusy = isBusy(usePlaybackChannelRuntimeView(deckId));
  const handleLoad = async (radio: Radio) => {
    if (!isBusy(getPlaybackChannelRuntime(deckId))) {
      await getDjDeckModule()
        .deck(deckId)
        .load({ autoPlay: false, radio, type: "track" });
      onLoaded?.();
    }
  };
  return (
    <FoundSongs
      versions={(song) => (
        <SongVersions
          blocked={isDeckBusy ? "This deck is playing. Pause it first." : null}
          onArriving={showArrivalOn(deckId)}
          onLoad={handleLoad}
          song={song}
        />
      )}
    />
  );
}
