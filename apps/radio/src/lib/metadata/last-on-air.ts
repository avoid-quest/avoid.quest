import { LiveStatusSchema, pickImage } from "@avoid.quest/sources";
import { Option, Schema } from "effect";

import { showLine } from "./display";
import type { LiveStatus, RadioNowPlaying } from "./types";

export const LAST_ON_AIR_KEY = "radio-last-on-air";
/**
 * The show's picture for a row, which is 40 px wide on screens with up to three pixels to one. One of
 * unknown size stays out of it: two stations give only originals, of up to a megabyte.
 */
export const rowPictureOf = (
  metadata: Pick<LiveStatus, "images"> | null | undefined
): string | undefined =>
  pickImage(
    metadata?.images?.filter(({ width }) => width),
    { width: 120 }
  )?.url;

/** `line` and `picture` are for the page's first screen, which has no code to make them. */
type LastOnAir = Omit<RadioNowPlaying, "description"> & {
  line: string;
  picture?: string;
};
type Kept = Readonly<Record<string, LastOnAir | undefined>>;

const decodeLastOnAir = Schema.decodeUnknownOption(
  Schema.Struct({
    ...LiveStatusSchema.fields,
    artworkUrl: Schema.NullOr(Schema.String),
    line: Schema.String,
    picture: Schema.optional(Schema.String),
    rawTitle: Schema.NullOr(Schema.String),
    source: Schema.String,
    stationDescription: Schema.NullOr(Schema.String),
    stationName: Schema.NullOr(Schema.String),
    streamUrl: Schema.String,
  })
);

let kept: Kept | undefined;

const readStored = (): Kept => {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(LAST_ON_AIR_KEY) ?? "{}"
    );
    return Object.fromEntries(
      Object.entries(stored ?? {}).map(([streamUrl, show]) => [
        streamUrl,
        Option.getOrUndefined(decodeLastOnAir(show)),
      ])
    );
  } catch {
    // Blocked or damaged: it is asked for anyway.
    return {};
  }
};
const read = (): Kept => (kept ??= readStored());
const isStillOn = (show: LastOnAir | undefined): show is LastOnAir =>
  (show?.endsAt ?? 0) > Date.now();

/** What this browser saw there last, while that is still on. */
export function lastOnAir(streamUrl: string): RadioNowPlaying | undefined {
  const show = read()[streamUrl];
  return isStillOn(show) ? show : undefined;
}

/** Only a show that says when it ends is kept, and only until then. */
export function keepOnAir(
  streamUrl: string,
  { description: _, ...show }: RadioNowPlaying
): void {
  const last = {
    ...show,
    line: showLine(show),
    picture: rowPictureOf(show),
  };
  kept = Object.fromEntries(
    Object.entries({ ...read(), [streamUrl]: last }).filter(([, each]) =>
      isStillOn(each)
    )
  );
  try {
    localStorage.setItem(LAST_ON_AIR_KEY, JSON.stringify(kept));
  } catch {
    // Full or blocked: the next visit asks first.
  }
}
