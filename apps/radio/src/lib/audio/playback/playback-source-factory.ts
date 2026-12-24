import { AppError } from "@avoid.quest/error";

import { shouldUseNativeSinglePlayback } from "../../collections/settings.js";
import { blameApple, isAppleToBlame } from "./browser-support.js";
import { MediaElementPlaybackSource } from "./media-element-playback-source.js";
import type {
  PlaybackSource,
  PlaybackSourceCallbacks,
} from "./playback-source.js";
import { isLiveRadioSource } from "./radio-source-kind.js";
import type { RadioSourceKind } from "./radio-source-kind.js";
import type { Radio } from "./types.js";

export type { RadioSourceKind } from "./radio-source-kind.js";

const whyRefused = (radio: Radio, sourceKind?: RadioSourceKind): string => {
  if (!isLiveRadioSource(radio, sourceKind)) {
    return blameApple("can't play this here");
  }
  // Single needs no Web Audio, until somebody chooses a speaker or a delay.
  return shouldUseNativeSinglePlayback()
    ? blameApple(
        "play live radio only in Single",
        "plays live radio only in Single"
      )
    : blameApple("can't play live radio with your output settings");
};

function assertSupportedRadioGraph(
  radio: Radio,
  sourceKind?: RadioSourceKind
): void {
  if (isAppleToBlame(radio, sourceKind)) {
    throw new AppError({
      category: "validation",
      code: "UNSUPPORTED_RADIO_GRAPH",
      safeMessage: whyRefused(radio, sourceKind),
    });
  }
}

function createPlaybackSource(
  context: AudioContext | null,
  sourceId: string,
  callbacks: PlaybackSourceCallbacks = {}
): PlaybackSource {
  return new MediaElementPlaybackSource(context, sourceId, callbacks);
}

export { assertSupportedRadioGraph, createPlaybackSource };
