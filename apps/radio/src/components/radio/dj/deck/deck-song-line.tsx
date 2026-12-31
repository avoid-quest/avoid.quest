// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button } from "@avoid.quest/ui";

import { SongLine } from "@/components/radio/song-line";
import type { Radio } from "@/lib/audio";
import type { DeckId } from "@/lib/dj-deck";
import {
  deckName,
  otherDeck,
  sendAnswer,
  undoSong,
  useAnswerOnDeck,
} from "@/lib/stores/song-deck-store";
import { stationKey, useSongQuestion } from "@/lib/stores/song-question-store";

import { DeckFoundSongs } from "../deck-found-songs";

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
  const { isSent, note, trouble } = useAnswerOnDeck(deckId, song);
  const target = otherDeck(deckId);
  const name = deckName(target);

  const handlePress = () => {
    if (isSent) {
      void undoSong(target);
    } else if (song) {
      sendAnswer(deckId, song);
    }
  };

  return (
    <SongLine
      action={
        <Button
          aria-label={`Load it on ${name}`}
          aria-pressed={isSent}
          className="min-w-16 shrink-0"
          onClick={handlePress}
          size="xs"
          variant={isSent ? "default" : "outline"}
        >
          {name}
        </Button>
      }
      className="mt-1.5 px-2"
      renderList={(close) => (
        <DeckFoundSongs deckId={target} label={name} onLoaded={close} />
      )}
      note={note}
      place={deckId}
      radio={radio}
      trouble={trouble}
    />
  );
}
