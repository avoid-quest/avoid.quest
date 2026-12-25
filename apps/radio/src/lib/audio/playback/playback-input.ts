import { isMixcloudStreamUrl } from "@avoid.quest/sources/mixcloud";

import { isStaticAudioMetadata } from "@/lib/platform-types";
import {
  isSoundCloudCorsAllowedCdnHostname,
  validateSoundCloudCdnUrl,
} from "@/lib/platform-url-policy";
import { mimeTypeOf } from "@/lib/source-strip";

import type { PlaybackInput } from "./playback-source.js";
import {
  isRadioBlackoutStreamUrl,
  RADIO_BLACKOUT_STREAM_URL,
} from "./radio-blackout.js";
import { isLiveRadioSource } from "./radio-source-kind.js";
import type { RadioSourceKind } from "./radio-source-kind.js";
import { inferStreamFormat } from "./stream-format.js";
import type { Radio } from "./types.js";
import { isSameOriginPlaybackPath } from "./url-validation.js";

const STREAM_URL_OVERRIDES: Readonly<Record<string, string>> = {
  "https://n03.radiojar.com/78cxy6wkxtzuv": "https://stream.radioalhara.net/ra",
  "https://radio.syg.ma/audio.ogg": "https://radio.syg.ma/audio.mp3",
  "https://stream-relay-geo.ntslive.net/stream":
    "https://streams.radiomast.io/nts1",
  "https://stream-relay-geo.ntslive.net/stream2":
    "https://streams.radiomast.io/nts2",
};

/** Preserve the origin; query/hash and trailing slash must not bypass. */
function streamOverrideIdentity(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const path =
      parsed.pathname.length > 1 && parsed.pathname.endsWith("/")
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname;
    return `${parsed.origin}${path}`;
  } catch {
    return null;
  }
}

const STREAM_URL_OVERRIDE_BY_IDENTITY = new Map<string, string>(
  Object.entries(STREAM_URL_OVERRIDES).flatMap(([from, to]) => {
    const identity = streamOverrideIdentity(from);
    return identity ? [[identity, to] as const] : [];
  })
);

function resolveStreamUrlOverride(streamUrl: string): string | undefined {
  return (
    STREAM_URL_OVERRIDES[streamUrl] ??
    STREAM_URL_OVERRIDE_BY_IDENTITY.get(streamOverrideIdentity(streamUrl) ?? "")
  );
}

export function toPlaybackInput(
  radio: Radio,
  sourceKind?: RadioSourceKind
): PlaybackInput {
  const src = isRadioBlackoutStreamUrl(radio.streamUrl)
    ? RADIO_BLACKOUT_STREAM_URL
    : (resolveStreamUrlOverride(radio.streamUrl) ?? radio.streamUrl);
  const format =
    radio.streamFormat ??
    (radio.platformMetadata?.platform === "radio-browser" &&
    radio.platformMetadata.hls
      ? "hls"
      : inferStreamFormat(src));
  const soundCloudValidation = validateSoundCloudCdnUrl(src);
  // A station may keep its recordings on SoundCloud or Mixcloud.
  const platform = radio.platformMetadata?.platform;
  const isTrustedSoundCloudHls =
    (platform === "soundcloud" || platform === "radio-shows") &&
    soundCloudValidation.ok &&
    soundCloudValidation.parsed.protocol === "https:" &&
    isSoundCloudCorsAllowedCdnHostname(soundCloudValidation.parsed.hostname);
  // Mixcloud's stream hosts send ACAO * (see mixcloud/RESEARCH.md).
  const isTrustedMixcloudHls =
    (platform === "mixcloud" || platform === "radio-shows") &&
    isMixcloudStreamUrl(src);
  const allowNativeHls =
    format === "hls" &&
    (isSameOriginPlaybackPath(src) ||
      isTrustedSoundCloudHls ||
      isTrustedMixcloudHls);
  return {
    ...(allowNativeHls ? { allowNativeHls: true } : {}),
    format,
    live:
      isLiveRadioSource(radio, sourceKind) ||
      (isStaticAudioMetadata(radio.platformMetadata) ? undefined : false),
    mimeType: mimeTypeOf(radio, radio.streamUrl),
    src,
  };
}
