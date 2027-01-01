// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, cn } from "@avoid.quest/ui";
import { XIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { SongNames, SongRow } from "@/components/radio/song-line";
import type { DeckId } from "@/lib/dj-deck";
import {
  loadNextSong,
  undoSong,
  useNextSong,
} from "@/lib/stores/song-deck-store";

/** The song that is next on a deck. Once it is there: what it took the place of, one press away. */
export function DeckNextLine({
  className,
  deckId,
}: {
  className?: string;
  deckId: DeckId;
}) {
  const { before, canLoad, next, trouble } = useNextSong(deckId);
  const shown = next ?? before;
  const metadata = shown?.platformMetadata;
  const note = next ? "Next" : "Previous";

  const line = useRef<HTMLDivElement>(null);
  const hasFocus = useRef(false);
  const state = shown && note;
  const lastState = useRef(state);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the keyboard, which goes on from the deck: these buttons go away with a press, or when the track ends
  useLayoutEffect(() => {
    const saysSomethingElse = state !== lastState.current;
    lastState.current = state;
    // A button that goes away with the focus tells nobody, so it may be elsewhere by now.
    const { activeElement } = document;
    const isInLine = line.current?.contains(activeElement);
    const isLost = activeElement === document.body;
    if (hasFocus.current && (isInLine ? saysSomethingElse : isLost)) {
      line.current?.closest<HTMLElement>('[role="group"]')?.focus();
    }
    if (hasFocus.current) {
      hasFocus.current =
        line.current?.contains(document.activeElement) ?? false;
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- "Load" goes away when the deck plays, maybe with the focus
  }, [state, canLoad]);

  return (
    <div
      onBlur={() => {
        hasFocus.current = false;
      }}
      onFocus={() => {
        hasFocus.current = true;
      }}
      ref={line}
    >
      <SongRow className={cn("mt-1.5 px-2", className)} open={Boolean(shown)}>
        {shown ? (
          <>
            <SongNames
              artist={
                metadata && "artist" in metadata ? metadata.artist : undefined
              }
              artworkUrl={shown.logoUrl}
              note={note}
              title={shown.name}
              trouble={trouble}
            />
            {canLoad || !next ? (
              <Button
                className="min-w-14 shrink-0"
                onClick={() => (next ? loadNextSong(deckId) : undoSong(deckId))}
                size="xs"
                variant="outline"
              >
                {next ? "Load" : "Undo"}
              </Button>
            ) : null}
            {next ? (
              <Button
                aria-label={`Take ${next.name} off`}
                className="text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => undoSong(deckId)}
                size="icon-sm"
                variant="ghost"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </>
        ) : null}
      </SongRow>
    </div>
  );
}
