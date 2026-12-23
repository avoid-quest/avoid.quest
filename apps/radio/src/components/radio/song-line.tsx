/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, cn, Collapsible, CollapsibleContent } from "@avoid.quest/ui";
import { Music2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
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

function Cover({ url }: { url: string | undefined }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  if (!url || url === failedUrl) {
    return (
      <span className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md">
        <Music2Icon
          aria-hidden="true"
          className="text-muted-foreground/40 size-4"
        />
      </span>
    );
  }
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError shows the empty cover
    <img
      alt=""
      className="bg-muted size-9 shrink-0 rounded-md object-cover"
      height={36}
      onError={() => setFailedUrl(url)}
      src={url}
      width={36}
    />
  );
}

type FoundSong = Extract<SongQuestion, { phase: "found" }>["song"];

function Answer({
  note,
  song,
  trouble,
}: Pick<SongLineProps, "note" | "trouble"> & { song: FoundSong }) {
  return (
    <div className="motion-safe:animate-in motion-safe:fade-in flex min-w-0 flex-1 items-center gap-2.5 text-left">
      <Cover url={song.artworkUrl} />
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
    </div>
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
