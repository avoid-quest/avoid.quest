/** What a DJ deck and a Node source know of what they play: its speed, format and type. */

import type { StreamFormat } from "@/lib/audio/playback/stream-format";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import type { Radio } from "@/lib/audio/playback/types";
import { STRIP_SPEED } from "@/lib/node-graph/schema";
import {
  isFileMetadata,
  isRadioBrowserMetadata,
  isStaticAudioMetadata,
} from "@/lib/platform-types";

/** Keeps a speed inside what the engine plays (0.5–2x). */
export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) {
    return 1;
  }
  return Math.min(STRIP_SPEED.max, Math.max(STRIP_SPEED.min, speed));
}

/**
 * How a stream plays, HLS or progressive, by DJ's rule: a track's own
 * format, then the radio's, then Radio Browser's HLS flag, then the URL.
 */
export function streamFormatOf(radio: Radio, streamUrl: string): StreamFormat {
  const metadata = radio.platformMetadata;
  if (metadata && "tracks" in metadata && metadata.tracks) {
    const track = metadata.tracks.find((item) => item.streamUrl === streamUrl);
    if (track && "format" in track && track.format) {
      return track.format;
    }
  }
  if (streamUrl === radio.streamUrl && radio.streamFormat) {
    return radio.streamFormat;
  }
  if (
    streamUrl === radio.streamUrl &&
    isRadioBrowserMetadata(metadata) &&
    metadata.hls
  ) {
    return "hls";
  }
  return inferStreamFormat(streamUrl);
}

/** What a file is, as the `blob:` address of a picked one doesn't tell. */
export function mimeTypeOf(
  { platformMetadata: metadata }: Radio,
  streamUrl: string
): string | undefined {
  if (isStaticAudioMetadata(metadata) && metadata.tracks) {
    return metadata.tracks.find((track) => track.streamUrl === streamUrl)
      ?.mimeType;
  }
  return isStaticAudioMetadata(metadata) || isFileMetadata(metadata)
    ? metadata.mimeType
    : undefined;
}
