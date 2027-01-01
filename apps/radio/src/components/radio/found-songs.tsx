// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, cn, ScrollArea } from "@avoid.quest/ui";
import { Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { putSongBack, removeSong } from "@/lib/collections/found-songs";
import type { FoundSong } from "@/lib/collections/found-songs";
import { useFoundSongs } from "@/lib/hooks/use-found-songs";
import { announceSong } from "@/lib/stores/song-question-store";

import { EmptyHint } from "./empty-hint";
import { SongCover } from "./song-cover";
import {
  StationRowSubtitle,
  StationRowText,
  stationRowButtonClassName,
  stationRowClassName,
} from "./station-row";

const COPIED_MS = 2000;
/** After this, the name of the day would be today's again. */
const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000;

/** "22:41" today, "Tue 22:41" this week, "14 Dec" before that. */
export function foundWhen(foundAt: number, now = new Date()): string {
  const date = new Date(foundAt);
  if (now.getTime() - foundAt > SIX_DAYS_MS) {
    return date.toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    });
  }
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(date.toDateString() === now.toDateString() ? {} : { weekday: "short" }),
  });
}

function CopyButton({ song }: { song: FoundSong }) {
  const [isCopied, setIsCopied] = useState(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- a timer, after which the button says Copy again
  useEffect(() => {
    if (!isCopied) {
      return;
    }
    const timer = setTimeout(() => setIsCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(
        [song.artist, song.title].filter(Boolean).join(" – ")
      );
      setIsCopied(true);
      announceSong("Copied");
    } catch {
      announceSong("Couldn't copy it");
    }
  };
  return (
    <Button
      aria-label={`${isCopied ? "Copied" : "Copy"} ${song.title}`}
      className="min-w-14 shrink-0"
      onClick={handleCopy}
      size="xs"
      variant="outline"
    >
      {isCopied ? "Copied" : "Copy"}
    </Button>
  );
}

/**
 * The songs a listener asked about, newest first. With `renderVersions`, one press opens a song to them;
 * without, its name can be copied.
 */
export function FoundSongs({
  renderVersions,
}: {
  renderVersions?: (song: FoundSong) => ReactNode;
}) {
  const songs = useFoundSongs();
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const handleRemove = (song: FoundSong) => {
    removeSong(song.id);
    toast.success(`Removed "${song.title}"`, {
      action: { label: "Undo", onClick: () => putSongBack(song) },
    });
    // Its button is gone, and the keyboard goes on from the list.
    list.current?.focus();
  };

  return (
    <div
      aria-label="Found songs"
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      ref={list}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A fieldset groups what a form asks for, and this is a list.
      role="group"
      tabIndex={-1}
    >
      {songs.length === 0 ? (
        <EmptyHint>Songs you identify are kept here</EmptyHint>
      ) : (
        <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-x-hidden">
          <ul className="flex w-0 min-w-full flex-col gap-1">
            {songs.map((song) => {
              const isOpen = song.id === openId;
              const row = (
                <>
                  <SongCover url={song.artworkUrl} />
                  <StationRowText
                    indicator={
                      <time
                        className="text-muted-foreground text-2xs ml-auto shrink-0 pl-1 font-mono tabular-nums"
                        dateTime={new Date(song.foundAt).toISOString()}
                      >
                        {foundWhen(song.foundAt)}
                      </time>
                    }
                    title={song.title}
                  >
                    <StationRowSubtitle>
                      {[song.artist, song.station].filter(Boolean).join(" · ")}
                    </StationRowSubtitle>
                  </StationRowText>
                </>
              );
              return (
                <li key={song.id}>
                  <div className={cn(stationRowClassName, "pr-1.5")}>
                    {renderVersions ? (
                      <button
                        aria-expanded={isOpen}
                        className={stationRowButtonClassName}
                        onClick={() => setOpenId(isOpen ? null : song.id)}
                        type="button"
                      >
                        {row}
                      </button>
                    ) : (
                      <>
                        <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          {row}
                        </div>
                        <CopyButton song={song} />
                      </>
                    )}
                    <Button
                      aria-label={`Remove ${song.title}`}
                      className="shrink-0"
                      onClick={() => handleRemove(song)}
                      size="icon-sm"
                      tone="muted"
                      variant="ghost"
                    >
                      <Trash2Icon aria-hidden="true" className="size-3.5" />
                    </Button>
                  </div>
                  {isOpen ? renderVersions?.(song) : null}
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}
