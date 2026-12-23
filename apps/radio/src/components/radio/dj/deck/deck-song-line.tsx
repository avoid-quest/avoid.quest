// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button } from "@avoid.quest/ui";
import { useEffect } from "react";

import { SongLine } from "@/components/radio/song-line";
import type { Radio } from "@/lib/audio";
import type { DeckId } from "@/lib/dj-deck";
import {
  deckName,
  loadSongOnDeck,
  otherDeck,
  stopSongForDeck,
  undoSongOnDeck,
  useSongOnDeck,
} from "@/lib/stores/song-deck-store";
import { stationKey, useSongQuestion } from "@/lib/stores/song-question-store";

/** Which song a deck plays. The answer can go to the other deck, where it waits, paused. */
export function DeckSongLine({
  deckId,
  radio,
}: {
  deckId: DeckId;
  radio: Radio;
}) {
  const question = useSongQuestion(deckId, stationKey(radio));
  const song = question?.phase === "found" ? question.song : null;
  const { action, note, trouble } = useSongOnDeck(deckId, song);
  const target = deckName(otherDeck(deckId));

  useEffect(() => () => stopSongForDeck(deckId), [deckId]);

  const handlePress = () => {
    if (action === "stop") {
      stopSongForDeck(deckId);
    } else if (action === "undo") {
      void undoSongOnDeck(deckId);
    } else if (song) {
      void loadSongOnDeck(deckId, song);
    }
  };
  const labels = { load: target, stop: "Stop", undo: "Undo" };

  return (
    <SongLine
      action={
        action ? (
          <Button
            aria-label={action === "load" ? `Load it on ${target}` : undefined}
            className="min-w-16 shrink-0"
            onClick={handlePress}
            size="xs"
            variant="outline"
          >
            {labels[action]}
          </Button>
        ) : null
      }
      className="mt-1.5 px-2"
      note={note}
      place={deckId}
      radio={radio}
      trouble={trouble}
    />
  );
}
