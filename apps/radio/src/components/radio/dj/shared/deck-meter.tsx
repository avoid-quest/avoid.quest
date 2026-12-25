import { LevelMeter } from "@avoid.quest/ui";
import type { LevelMeterProps } from "@avoid.quest/ui";

import { deskLevelReader } from "@/lib/on-player/level";

/** How loud a deck is, after its fader. */
export function DeckMeter({
  deckId,
  ...props
}: { deckId: "deck-a" | "deck-b" } & Pick<
  LevelMeterProps,
  "className" | "orientation"
>) {
  const read = deskLevelReader(deckId);
  return (
    <LevelMeter
      label={`Deck ${deckId === "deck-a" ? "A" : "B"} level`}
      read={read}
      {...props}
    />
  );
}
