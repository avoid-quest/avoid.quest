import { isStaticAudioUrl, validatePublicHttpUrl } from "@avoid.quest/sources";
import type { StreamFormat } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import {
  isSpotifyShortLink,
  parseSpotifyRef,
  Spotify,
} from "@avoid.quest/sources/spotify";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";

type PlayablePlatform =
  | "bandcamp"
  | "mixcloud"
  | "radiogarden"
  | "soundcloud"
  | "spotify"
  | "static-audio"
  | "youtube";

export const MIXCLOUD_UNSUPPORTED_LINK_MESSAGE =
  "Only Mixcloud show links are supported.";
export const SPOTIFY_UNSUPPORTED_LINK_MESSAGE =
  "Only Spotify track, album, and playlist links are supported.";

const SPOTIFY_TRACK_PLACEHOLDER_PREFIX = "spotify:track:";
const MIXCLOUD_PAGE_HOSTS = new Set([
  "mixcloud.com",
  "www.mixcloud.com",
  "m.mixcloud.com",
]);
const SPOTIFY_PAGE_HOSTS = new Set([
  "open.spotify.com",
  "play.spotify.com",
  "spotify.com",
  "www.spotify.com",
]);
const SOUNDCLOUD_CORS_ALLOWED_HOSTS = new Set([
  "cf-hls-media.sndcdn.com",
  "playback.media-streaming.soundcloud.cloud",
]);
const MAX_MIXCLOUD_STREAM_URL_LENGTH = 2048;
// `dl` serves progressive M4A, `aod` serves HLS and DASH.
const MIXCLOUD_STREAM_HOSTNAMES = new Set([
  "dl.mixcloud.stream",
  "aod.mixcloud.stream",
]);
const SOUNDCLOUD_CDN_SUFFIXES = [
  ".sndcdn.com",
  ".soundcloud.com",
  ".soundcloud.cloud",
];

const TRAILING_DOTS = /\.+$/u;

/** `example.com.` is `example.com`, as Kit's parsers and `PublicDns` read it. */
function withoutTrailingDot(hostname: string): string {
  return hostname.replace(TRAILING_DOTS, "");
}

type ValidatedPlatformUrl =
  | { ok: true; parsed: URL; url: string }
  | { ok: false; reason: string };

function parseHttpsUrlNoCreds(value: string): ValidatedPlatformUrl {
  const validation = validatePublicHttpUrl(value);
  if (!validation.ok) {
    return { ok: false, reason: validation.reason };
  }
  const { parsed } = validation;
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "invalid-protocol" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials-not-allowed" };
  }
  return { ok: true, parsed, url: parsed.toString() };
}

function getNormalizedHost(input: string): string | null {
  try {
    const parsed = new URL(input.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return withoutTrailingDot(parsed.hostname);
  } catch {
    return null;
  }
}

export function parseSpotifyTrackPlaceholder(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith(SPOTIFY_TRACK_PLACEHOLDER_PREFIX)) {
    return null;
  }
  const ref = parseSpotifyRef(trimmed);
  return ref?.kind === "track" ? ref.id : null;
}

export function getSpotifyTrackPlaceholder(spotifyId: string): string {
  return `${SPOTIFY_TRACK_PLACEHOLDER_PREFIX}${spotifyId}`;
}

export function isPlayableSpotifyRef(url: string): boolean {
  const ref = parseSpotifyRef(url);
  return (
    ref !== undefined &&
    (ref.kind === "track" || ref.kind === "album" || ref.kind === "playlist")
  );
}

export function isSpotifyPageUrl(url: string): boolean {
  const host = getNormalizedHost(url);
  if (host && SPOTIFY_PAGE_HOSTS.has(host)) {
    return true;
  }
  return isSpotifyShortLink(url) || parseSpotifyRef(url) !== undefined;
}

function isMixcloudPageUrl(url: string): boolean {
  const host = getNormalizedHost(url);
  return host !== null && MIXCLOUD_PAGE_HOSTS.has(host);
}

export function isMixcloudShowUrl(url: string): boolean {
  return Mixcloud.parseUrl(url)?.kind === "mix";
}

export function detectPlayablePlatformFromUrl(
  url: string
): PlayablePlatform | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  if (Bandcamp.parseUrl(trimmed)) {
    return "bandcamp";
  }
  if (SoundCloud.parseUrl(trimmed)) {
    return "soundcloud";
  }
  if (Mixcloud.parseUrl(trimmed) || isMixcloudPageUrl(trimmed)) {
    return "mixcloud";
  }
  if (RadioGarden.parseUrl(trimmed)) {
    return "radiogarden";
  }
  if (Spotify.parseUrl(trimmed) || isSpotifyPageUrl(trimmed)) {
    return "spotify";
  }
  if (parseYouTubeUrl(trimmed)) {
    return "youtube";
  }
  if (isStaticAudioUrl(trimmed)) {
    return "static-audio";
  }
  return null;
}

export function validateBandcampCdnUrl(url: string): ValidatedPlatformUrl {
  const base = parseHttpsUrlNoCreds(url);
  if (!base.ok) {
    return base;
  }
  const hostname = withoutTrailingDot(base.parsed.hostname);
  if (!hostname.endsWith(".bcbits.com") || hostname === ".bcbits.com") {
    return { ok: false, reason: "disallowed-host" };
  }
  return base;
}

export function validateMixcloudStreamUrl(url: string): ValidatedPlatformUrl {
  if (url.length > MAX_MIXCLOUD_STREAM_URL_LENGTH) {
    return { ok: false, reason: "invalid-url" };
  }
  const base = parseHttpsUrlNoCreds(url);
  if (!base.ok) {
    return base;
  }
  return MIXCLOUD_STREAM_HOSTNAMES.has(withoutTrailingDot(base.parsed.hostname))
    ? base
    : { ok: false, reason: "disallowed-host" };
}

export function isSoundCloudCorsAllowedCdnHostname(hostname: string): boolean {
  return SOUNDCLOUD_CORS_ALLOWED_HOSTS.has(withoutTrailingDot(hostname));
}

export function validateSoundCloudCdnUrl(url: string): ValidatedPlatformUrl {
  const base = parseHttpsUrlNoCreds(url);
  if (!base.ok) {
    return base;
  }
  const hostname = withoutTrailingDot(base.parsed.hostname);
  const allowed = SOUNDCLOUD_CDN_SUFFIXES.some((suffix) =>
    hostname.endsWith(suffix)
  );
  return allowed ? base : { ok: false, reason: "disallowed-host" };
}

/**
 * Use kit's `BrowserMediaFacts` (`StreamFormat.browser`) to check whether a
 * format can play through Web Audio without tainting or CORS failures.
 */
export function isWebAudioCapableFormat(format: StreamFormat): boolean {
  return (
    format.browser?.playable !== "no" && format.browser?.webAudio === "yes"
  );
}
