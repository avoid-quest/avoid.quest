import { LiveStatusSchema, pickImage } from "@avoid.quest/sources";
import { Option, Schema } from "effect";

import { showLine } from "./display";
import type { LiveStatus, RadioNowPlaying } from "./types";

export const LAST_ON_AIR_KEY = "radio-last-on-air";
export const rowPictureOf = (
  metadata: Pick<LiveStatus, "images"> | null | undefined
): string | undefined =>
  pickImage(
    metadata?.images?.filter(({ width }) => width),
    { width: 120 }
  )?.url;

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
    return {};
  }
};
const read = (): Kept => (kept ??= readStored());
const isStillOn = (show: LastOnAir | undefined): show is LastOnAir =>
  (show?.endsAt ?? 0) > Date.now();

export function lastOnAir(streamUrl: string): RadioNowPlaying | undefined {
  const show = read()[streamUrl];
  return isStillOn(show) ? show : undefined;
}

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
  } catch {}
}
