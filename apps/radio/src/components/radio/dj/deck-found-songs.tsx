import type { DeckId } from "@/lib/dj-deck";
import { openVersion } from "@/lib/found-songs/find-versions";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";
import { sendSong } from "@/lib/stores/song-deck-store";

import { FoundSongs } from "../found-songs";
import { SongVersions } from "../song-versions";

export function DeckFoundSongs({
  deckId,
  label,
  onLoaded,
}: {
  deckId: DeckId;
  label?: string;
  onLoaded?: () => void;
}) {
  const { isLoading, isPlaying } = usePlaybackChannelRuntimeView(deckId);
  return (
    <FoundSongs
      renderVersions={(song) => (
        <SongVersions
          label={label ?? (isPlaying || isLoading ? "Next" : "Load")}
          onLoad={async ({ url }) => {
            const result = await sendSong(
              deckId,
              song,
              async (signal) => {
                const version = await openVersion(url, signal);
                return version?.radio ?? null;
              },
              "Doesn't play here"
            );
            if (result === "loaded") {
              onLoaded?.();
            }
            return result;
          }}
          song={song}
        />
      )}
    />
  );
}
