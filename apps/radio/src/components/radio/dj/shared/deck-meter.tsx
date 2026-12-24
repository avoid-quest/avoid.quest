import { LevelMeter } from "@avoid.quest/ui";
import type { LevelMeterProps } from "@avoid.quest/ui";

import { useDeskLevel } from "@/lib/hooks/use-level";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

/** How loud a deck is, after its fader. */
export function DeckMeter({
  deckId,
  ...props
}: { deckId: "deck-a" | "deck-b" } & Pick<
  LevelMeterProps,
  "className" | "orientation"
>) {
  const { soundId } = usePlaybackChannelRuntimeView(deckId);
  const read = useDeskLevel(deckId, soundId);
  return (
    <LevelMeter
      label={`Deck ${deckId === "deck-a" ? "A" : "B"} level`}
      read={read}
      {...props}
    />
  );
}
