import { canRouteThroughWebAudio } from "@avoid.quest/media/playback";

import { mimeTypeOf, streamFormatOf } from "../../source-strip.js";
import { isLiveRadioSource } from "./radio-source-kind.js";
import type { RadioSourceKind } from "./radio-source-kind.js";
import type { Radio } from "./types.js";

export { isWebKitBrowser } from "@avoid.quest/media/playback";

export const isAppleToBlame = (
  radio: Radio,
  sourceKind?: RadioSourceKind,
  streamUrl = radio.streamUrl
): boolean =>
  !canRouteThroughWebAudio({
    live: isLiveRadioSource(radio, sourceKind),
    mimeType: mimeTypeOf(radio, streamUrl),
    protocol: streamFormatOf(radio, streamUrl),
    url: streamUrl,
  });

export const blameApple = (iPhones: string, safari = iPhones): string =>
  /\biP(?:hone|od)\b/u.test(navigator.userAgent)
    ? `iPhones ${iPhones}. Get a serious phone.`
    : `Safari ${safari}. Use a serious browser.`;
