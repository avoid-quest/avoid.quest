/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  Button,
  cn,
  Collapsible,
  CollapsibleContent,
  LateSpinner,
} from "@avoid.quest/ui";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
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
  /** The kept songs, where one can do more than be copied. */
  renderList?: (close: () => void) => ReactNode;
  /** Why the action didn't work, for a moment in the artist's place too. */
  trouble?: string | null;
};

type FoundSong = Extract<SongQuestion, { phase: "found" }>["song"];

/** A song's cover and names, and one more thing to say of it. */
export function SongNames({
  artist,
  artworkUrl,
  note,
  title,
  trouble,
}: Pick<SongLineProps, "note" | "trouble"> &
  Pick<FoundSong, "artist" | "artworkUrl" | "title">) {
  return (
    <>
      <SongCover url={artworkUrl} />
      <div className="min-w-0 flex-1">
        <p
          className="truncate text-sm leading-tight font-medium"
          dir="auto"
          title={title}
        >
          {title}
        </p>
        <p className="text-muted-foreground flex min-w-0 items-baseline gap-2 text-xs">
          {artist && !trouble ? (
            // Where it gets narrow, news makes the artist shorter, and the artist the rest.
            <span
              className={cn("min-w-0 truncate", note && "shrink-[99]")}
              dir="auto"
              title={artist}
            >
              {artist}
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
    </>
  );
}

/** Room for one song, which is only there while it is `open`. */
export function SongRow({
  children,
  className,
  open,
}: {
  children: ReactNode;
  className?: string;
  open: boolean;
}) {
  return (
    <Collapsible open={open}>
      <CollapsibleContent>
        <div
          className={cn(
            "flex h-9 min-w-0 items-center gap-2.5 pr-1",
            className
          )}
          data-slot="song-line"
        >
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Answer({
  note,
  renderList,
  song,
  trouble,
}: Pick<SongLineProps, "note" | "renderList" | "trouble"> & {
  song: FoundSong;
}) {
  const answer = useRef<HTMLButtonElement>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  const [isListLoading, startOpening] = useTransition();
  // The list closes on the way down, so a click alone would open it again.
  const wasOpen = useRef(false);
  const handlePointerDown = () => {
    wasOpen.current = isListOpen;
  };
  const handleClick = () => {
    const isOpening = !wasOpen.current;
    startOpening(() => setIsListOpen(isOpening));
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
        <SongNames {...song} note={note} trouble={trouble} />
        {isListLoading ? <LateSpinner className="shrink-0" /> : null}
      </button>
      <FoundSongsPanel
        anchor={answer}
        onOpenChange={setIsListOpen}
        open={isListOpen}
      >
        {renderList?.(() => setIsListOpen(false))}
      </FoundSongsPanel>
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
  renderList,
  trouble,
}: SongLineProps) {
  const station = stationKey(radio);
  const question = useSongQuestion(place, station);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the question of which song it is, which is over once another station plays or its last line is gone
  useEffect(() => followStation(place, station), [place, station]);

  return (
    <SongRow className={className} open={question !== null}>
      {question?.phase === "found" ? (
        <>
          <Answer
            note={note}
            renderList={renderList}
            song={question.song}
            trouble={trouble}
          />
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
    </SongRow>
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
