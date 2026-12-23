/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, cn, Collapsible, CollapsibleContent } from "@avoid.quest/ui";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Radio } from "@/lib/audio";
import {
  closeSongQuestion,
  followStation,
  stationKey,
  useSongAnnouncement,
  useSongQuestion,
} from "@/lib/stores/song-question-store";
import type { SongQuestion } from "@/lib/stores/song-question-store";

import { FoundSongsPanel } from "./found-songs-opener";
import { SongCover } from "./song-cover";

type SongLineProps = {
  /** What else a listener can do with the answer, before "Close". */
  action?: ReactNode;
  className?: string;
  /** Said beside the artist, instead of where the song is kept. */
  note?: string | null;
  /** Where it plays, e.g. a deck: each place has one question. */
  place: string;
  radio: Radio;
  /** Why the action didn't work, for a moment in the artist's place too. */
  trouble?: string | null;
};

type FoundSong = Extract<SongQuestion, { phase: "found" }>["song"];

function Answer({
  note,
  song,
  trouble,
}: Pick<SongLineProps, "note" | "trouble"> & { song: FoundSong }) {
  const answer = useRef<HTMLButtonElement>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  // The list closes on the way down, so a click alone would open it again.
  const wasOpen = useRef(false);
  const handlePointerDown = () => {
    wasOpen.current = isListOpen;
  };
  const handleClick = () => {
    setIsListOpen(!wasOpen.current);
    wasOpen.current = false;
  };
  return (
    <>
      <button
        aria-expanded={isListOpen}
        aria-haspopup="dialog"
        className="motion-safe:animate-in motion-safe:fade-in focus-visible:ring-ring/50 hover:bg-muted/40 flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-inset"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        ref={answer}
        type="button"
      >
        <SongCover url={song.artworkUrl} />
        <div className="min-w-0">
          <p
            className="truncate text-sm leading-tight font-medium"
            dir="auto"
            title={song.title}
          >
            {song.title}
          </p>
          <p className="text-muted-foreground flex min-w-0 items-baseline gap-2 text-xs">
            {song.artist && !trouble ? (
              // Where it gets narrow, news makes the artist shorter, and the artist the rest.
              <span
                className={cn("min-w-0 truncate", note && "shrink-[99]")}
                dir="auto"
                title={song.artist}
              >
                {song.artist}
              </span>
            ) : null}
            <span
              className={cn(
                "text-2xs min-w-0 truncate",
                !trouble && "font-mono",
                trouble || note ? "text-foreground" : "shrink-[99]"
              )}
            >
              {trouble ?? note ?? "Kept in Found songs"}
            </span>
          </p>
        </div>
      </button>
      <FoundSongsPanel
        anchor={answer}
        onOpenChange={setIsListOpen}
        open={isListOpen}
      />
    </>
  );
}

function Waiting({ question }: { question: SongQuestion }) {
  const isListening = "attempt" in question;
  const listening =
    question.phase === "listening" ? "Listening…" : "Looking it up…";
  return (
    <p
      className={cn(
        "min-w-0 flex-1 truncate text-xs",
        isListening ? "motion-safe:animate-pulse" : "text-muted-foreground"
      )}
    >
      {question.phase === "trouble" ? question.text : listening}
    </p>
  );
}

/**
 * Which song plays there, from the moment somebody asks in the menu until they close it or another
 * station plays. Until then it takes no room.
 */
export function SongLine({
  action,
  className,
  note,
  place,
  radio,
  trouble,
}: SongLineProps) {
  const station = stationKey(radio);
  const question = useSongQuestion(place, station);

  useEffect(() => followStation(place, station), [place, station]);

  return (
    <Collapsible open={question !== null}>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <div
          className={cn(
            "flex h-9 min-w-0 items-center gap-2.5 pr-1",
            className
          )}
          data-slot="song-line"
        >
          {question?.phase === "found" ? (
            <>
              <Answer note={note} song={question.song} trouble={trouble} />
              {action}
            </>
          ) : null}
          {question && question.phase !== "found" ? (
            <Waiting question={question} />
          ) : null}
          {question ? (
            <Button
              aria-label={"attempt" in question ? "Stop listening" : "Close"}
              className="text-muted-foreground hover:text-foreground shrink-0"
              onClick={() => closeSongQuestion(place, true)}
              size="icon-sm"
              variant="ghost"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Reads the answer out, once. */
export function SongAnnouncement() {
  return (
    <span aria-live="polite" className="sr-only">
      {useSongAnnouncement()}
    </span>
  );
}
