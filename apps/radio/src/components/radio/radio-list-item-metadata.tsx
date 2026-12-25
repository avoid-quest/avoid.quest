import { cn, MediaArtwork, usePictured } from "@avoid.quest/ui";
import type { ReactNode } from "react";

import type { Radio } from "@/lib/audio";
import { showLine } from "@/lib/metadata/display";
import { rowPictureOf } from "@/lib/metadata/last-on-air";
import type { LiveStatus } from "@/lib/metadata/types";

import { GenreBadges, splitGenres } from "./genre-badges";
import { RadioLogo } from "./radio-logo";

/** What a row shows of a station. When a show changes, its name waits for its picture. */
export function useRowShow(metadata: LiveStatus | null) {
  const shown = usePictured(metadata, rowPictureOf(metadata));
  return { metadata: shown, picture: rowPictureOf(shown) };
}

/** What is on in a row: the show's picture, or the station's logo. */
export function StationPicture({
  picture,
  radio,
}: {
  picture: string | undefined;
  radio: Radio;
}) {
  return (
    <MediaArtwork
      alt=""
      className="border-border/70 size-10 rounded-sm border"
      fallback={
        <RadioLogo
          className="size-full rounded-none border-0"
          decorative
          logoUrl={radio.logoUrl}
          name={radio.name}
        />
      }
      src={picture}
      title={radio.name}
    />
  );
}

export function RadioListItemMetadata({
  radio,
  metadata,
  fallback,
  className,
}: {
  radio: Radio;
  metadata?: LiveStatus | null;
  fallback?: ReactNode;
  className?: string;
}) {
  const identity = showLine(metadata);
  if (!identity) {
    return fallback ?? null;
  }
  const [genre] = splitGenres(metadata?.genre);

  return (
    <div
      className={cn("mt-0.5 flex min-w-0 items-center gap-1.5", className)}
      // Another show is another line: its badges don't slide over from the last one's.
      key={identity}
      title={`Now playing on ${radio.name}: ${identity}${genre ? `, ${genre}` : ""}`}
    >
      <p
        className="text-muted-foreground min-w-0 truncate text-xs leading-snug"
        dir="auto"
      >
        {identity}
      </p>
      <GenreBadges
        className="max-w-32 shrink-0 flex-nowrap"
        genre={metadata?.genre}
        limit={1}
      />
    </div>
  );
}
