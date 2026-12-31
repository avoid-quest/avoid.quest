import {
  isStaticAudioUrl,
  normalizeHostname,
  parseUrlAny,
  validatePublicHttpUrl,
} from "@avoid.quest/sources";
import type { StreamFormat } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { isMixcloudPageUrl, Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import {
  isSpotifyShortLink,
  parseSpotifyRef,
  Spotify,
} from "@avoid.quest/sources/spotify";
import { parseYouTubeUrl, YouTube } from "@avoid.quest/sources/youtube";

export type PlayablePlatform =
  | "bandcamp"
  | "mixcloud"
  | "radio-shows"
  | "radiogarden"
  | "soundcloud"
  | "spotify"
  | "static-audio"
  | "youtube";

/** What Radio's server gives an address for, by the page it is on. */
export type PagePlatform =
  | "bandcamp"
  | "mixcloud"
  | "radio-shows"
  | "soundcloud";

export const MIXCLOUD_UNSUPPORTED_LINK_MESSAGE =
  "Only Mixcloud shows, users and playlists play here.";
export const SPOTIFY_UNSUPPORTED_LINK_MESSAGE =
  "Only Spotify tracks, albums, playlists and artists play here.";

const SPOTIFY_TRACK_PLACEHOLDER_PREFIX = "spotify:track:";
const PAGE_TRACK_PREFIX = "page:";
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
const SOUNDCLOUD_CDN_SUFFIXES = [
  ".sndcdn.com",
  ".soundcloud.com",
  ".soundcloud.cloud",
];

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
    return normalizeHostname(parsed.hostname);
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

/** The page of a `page:` track, whose address is asked for when it plays. */
export function parsePageTrack(value: string): string | null {
  const url = value.startsWith(PAGE_TRACK_PREFIX)
    ? value.slice(PAGE_TRACK_PREFIX.length)
    : "";
  return URL.canParse(url) ? url : null;
}

export function getPageTrackPlaceholder(url: string): string {
  return `${PAGE_TRACK_PREFIX}${url}`;
}

export function isPagePlatform(
  platform: string | null
): platform is PagePlatform {
  return (
    platform === "bandcamp" ||
    platform === "mixcloud" ||
    platform === "radio-shows" ||
    platform === "soundcloud"
  );
}

export function isPlayableSpotifyRef(url: string): boolean {
  const ref = parseSpotifyRef(url);
  return (
    ref !== undefined &&
    ["album", "artist", "playlist", "track"].includes(ref.kind)
  );
}

export function isSpotifyPageUrl(url: string): boolean {
  const host = getNormalizedHost(url);
  if (host && SPOTIFY_PAGE_HOSTS.has(host)) {
    return true;
  }
  return isSpotifyShortLink(url) || parseSpotifyRef(url) !== undefined;
}

export function detectPlayablePlatformFromUrl(
  url: string
): PlayablePlatform | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  // First, as one station keeps its shows on Mixcloud.
  const station = Radio.parseUrl(trimmed);
  if (station) {
    return station.shape === "station" ? null : "radio-shows";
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

/** Only what tells links apart, so that a page doesn't load the rest. */
const LINKS = [
  { id: Radio.id, parseUrl: Radio.parseUrl },
  { id: Bandcamp.id, parseUrl: Bandcamp.parseUrl },
  { id: SoundCloud.id, parseUrl: SoundCloud.parseUrl },
  { id: Mixcloud.id, parseUrl: Mixcloud.parseUrl },
  { id: Spotify.id, parseUrl: Spotify.parseUrl },
  { id: YouTube.id, parseUrl: YouTube.parseUrl },
];
const SCHEME = /^[a-z][a-z\d+.-]*:/iu;
const HTTP_LINK = /^https?:\/\/\S+$/iu;

/**
 * The link that somebody pasted, also as an address bar gives it, without
 * `https://`; null for words to search for.
 */
export function pastedLink(text: string): string | null {
  const trimmed = text.trim();
  // As the search opens. To look for one takes the names of all stations.
  if (!trimmed) {
    return null;
  }
  if (HTTP_LINK.test(trimmed)) {
    return trimmed;
  }
  if (!parseUrlAny(trimmed, LINKS)) {
    return null;
  }
  return SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** Whether a link leads to a list: a show, an album, a user, a playlist. */
export function isListLink(url: string): boolean {
  return parseUrlAny(url, LINKS)?.shape === "collection";
}

export function validateBandcampCdnUrl(url: string): ValidatedPlatformUrl {
  const base = parseHttpsUrlNoCreds(url);
  if (!base.ok) {
    return base;
  }
  const host = normalizeHostname(base.parsed.hostname);
  if (!host.endsWith(".bcbits.com") || host === ".bcbits.com") {
    return { ok: false, reason: "disallowed-host" };
  }
  return base;
}

export function isSoundCloudCorsAllowedCdnHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  return SOUNDCLOUD_CORS_ALLOWED_HOSTS.has(host);
}

export function validateSoundCloudCdnUrl(url: string): ValidatedPlatformUrl {
  const base = parseHttpsUrlNoCreds(url);
  if (!base.ok) {
    return base;
  }
  const host = normalizeHostname(base.parsed.hostname);
  const allowed = SOUNDCLOUD_CDN_SUFFIXES.some((suffix) =>
    host.endsWith(suffix)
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
